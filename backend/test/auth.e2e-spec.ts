import { App, bearer, createApp, http, registerUser } from './helpers';

describe('Auth & users (e2e)', () => {
  let app: App;
  beforeAll(async () => {
    app = await createApp();
  });
  afterAll(async () => app.close());

  it('GET /api/health is public', async () => {
    const res = await http(app).get('/api/health').expect(200);
    expect(res.body).toEqual({ status: 'ok', ai: { enabled: false } });
  });

  it('registers a user (email normalised) and returns a token + profile', async () => {
    const res = await http(app)
      .post('/api/auth/register')
      .send({ name: 'Ada Lovelace', email: '  Ada@Example.COM ', password: 'correct horse' })
      .expect(201);
    expect(typeof res.body.accessToken).toBe('string');
    expect(res.body.user).toMatchObject({ name: 'Ada Lovelace', email: 'ada@example.com', hourlyRate: 50, currency: 'USD', timezone: 'UTC' });
    expect(res.body.user.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.body.user.passwordHash).toBeUndefined();
  });

  it('rejects a duplicate email with 409', async () => {
    const res = await http(app).post('/api/auth/register').send({ name: 'Other', email: 'ADA@example.com', password: 'whatever123' }).expect(409);
    expect(res.body).toMatchObject({ statusCode: 409, error: 'Conflict' });
    expect(typeof res.body.message).toBe('string');
  });

  it('validates registration input', async () => {
    const res = await http(app).post('/api/auth/register').send({ name: '', email: 'nope', password: 'short', extra: true }).expect(400);
    expect(res.body.statusCode).toBe(400);
    expect(res.body.error).toBe('Bad Request');
    expect(Array.isArray(res.body.message)).toBe(true);
    expect(res.body.message.join(' ')).toMatch(/email/);
    expect(res.body.message.join(' ')).toMatch(/password/);
    expect(res.body.message.join(' ')).toMatch(/extra should not exist/);
  });

  it('rejects an invalid timezone at registration', async () => {
    await http(app).post('/api/auth/register').send({ name: 'Tz', email: 'tz@example.com', password: 'password123', timezone: 'Mars/Base' }).expect(400);
  });

  it('logs in with correct credentials (case-insensitive email)', async () => {
    const res = await http(app).post('/api/auth/login').send({ email: 'ADA@EXAMPLE.com', password: 'correct horse' }).expect(200);
    expect(res.body.user.email).toBe('ada@example.com');
    const me = await http(app).get('/api/auth/me').set(bearer(res.body.accessToken)).expect(200);
    expect(me.body.id).toBe(res.body.user.id);
  });

  it('rejects wrong passwords and unknown users with 401', async () => {
    const a = await http(app).post('/api/auth/login').send({ email: 'ada@example.com', password: 'wrong password' }).expect(401);
    expect(a.body).toMatchObject({ statusCode: 401, error: 'Unauthorized' });
    await http(app).post('/api/auth/login').send({ email: 'ghost@example.com', password: 'whatever123' }).expect(401);
  });

  it('requires a valid token on protected routes', async () => {
    const missing = await http(app).get('/api/auth/me').expect(401);
    expect(missing.body).toMatchObject({ statusCode: 401, error: 'Unauthorized' });
    await http(app).get('/api/tasks').set(bearer('not-a-jwt')).expect(401);
    await http(app).get('/api/tasks').set('Authorization', 'Basic abc').expect(401);
  });

  it('GET /api/auth/me returns the profile including id', async () => {
    const u = await registerUser(app);
    const me = await http(app).get('/api/auth/me').set(bearer(u.token)).expect(200);
    expect(me.body).toEqual(expect.objectContaining({ id: u.user.id, name: u.user.name, email: u.user.email, hourlyRate: 50, currency: 'USD', timezone: 'UTC' }));
    expect(me.body.createdAt).toBeDefined();
  });

  it('PATCH /api/auth/me updates the profile and validates it', async () => {
    const u = await registerUser(app);
    const res = await http(app)
      .patch('/api/auth/me')
      .set(bearer(u.token))
      .send({ name: 'Renamed', hourlyRate: 120, currency: 'eur', timezone: 'Europe/Paris' })
      .expect(200);
    expect(res.body).toMatchObject({ name: 'Renamed', hourlyRate: 120, currency: 'EUR', timezone: 'Europe/Paris' });
    await http(app).patch('/api/auth/me').set(bearer(u.token)).send({ timezone: 'Nowhere/Land' }).expect(400);
    await http(app).patch('/api/auth/me').set(bearer(u.token)).send({ hourlyRate: -5 }).expect(400);
    await http(app).patch('/api/auth/me').set(bearer(u.token)).send({ email: 'x@y.z' }).expect(400);
  });

  it('returns a JSON error body for unknown routes and malformed JSON', async () => {
    const u = await registerUser(app);
    const nf = await http(app).get('/api/does-not-exist').set(bearer(u.token)).expect(404);
    expect(nf.body).toMatchObject({ statusCode: 404, error: 'Not Found' });
    const bad = await http(app).post('/api/tasks').set(bearer(u.token)).set('Content-Type', 'application/json').send('{"title":').expect(400);
    expect(bad.body).toMatchObject({ statusCode: 400, error: 'Bad Request' });
    expect(typeof bad.body.message).toBe('string');
  });

  it('sets security headers', async () => {
    const res = await http(app).get('/api/health').expect(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('serves the Swagger UI and OpenAPI JSON', async () => {
    await http(app).get('/api/docs').expect(200);
    const json = await http(app).get('/api/docs-json').expect(200);
    expect(json.body.paths['/api/tasks']).toBeDefined();
    expect(json.body.components.securitySchemes).toBeDefined();
  });
});
