import { INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createServer, IncomingMessage, Server, ServerResponse } from 'http';
import { AddressInfo } from 'net';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';

export type App = INestApplication;

/** Boots the full application against a fresh in-memory SQLite database. */
export async function createApp(env: Record<string, string> = {}): Promise<App> {
  Object.assign(process.env, env);
  Logger.overrideLogger(['error']);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ logger: ['error'] });
  configureApp(app);
  await app.init();
  return app;
}

export function http(app: App) {
  return request(app.getHttpServer());
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

let counter = 0;
export interface TestUser {
  token: string;
  user: { id: string; name: string; email: string; timezone: string; hourlyRate: number; currency: string };
}

export async function registerUser(app: App, overrides: Record<string, unknown> = {}): Promise<TestUser> {
  counter += 1;
  const res = await http(app)
    .post('/api/auth/register')
    .send({ name: `User ${counter}`, email: `user${counter}-${Date.now()}@example.com`, password: 'password123', ...overrides })
    .expect(201);
  return { token: res.body.accessToken, user: res.body.user };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface RecordedRequest {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: any;
}

export type FakeHandler = (req: IncomingMessage, res: ServerResponse, body: any) => void | Promise<void>;

/** A tiny stand-in for the FastAPI AI service that records every request. */
export class FakeAiService {
  server: Server;
  requests: RecordedRequest[] = [];
  handlers = new Map<string, FakeHandler>();
  url = '';
  closedStreams = 0;

  async start(): Promise<this> {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let body: any = undefined;
        try {
          body = raw ? JSON.parse(raw) : undefined;
        } catch {
          body = raw;
        }
        const path = (req.url ?? '').split('?')[0];
        this.requests.push({ method: req.method ?? 'GET', path, headers: req.headers, body });
        const handler = this.handlers.get(`${req.method} ${path}`);
        if (!handler) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ detail: { error: 'NOT_FOUND', message: `No route ${path}` } }));
          return;
        }
        void handler(req, res, body);
      });
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  on(route: string, handler: FakeHandler): this {
    this.handlers.set(route, handler);
    return this;
  }

  json(route: string, status: number, payload: unknown): this {
    return this.on(route, (_req, res) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    });
  }

  find(path: string): RecordedRequest[] {
    return this.requests.filter((r) => r.path === path);
  }

  last(path: string): RecordedRequest | undefined {
    const all = this.find(path);
    return all[all.length - 1];
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}

/** Parses an SSE body into its `data:` JSON events (comments skipped). */
export function sseEvents(text: string): any[] {
  return text
    .split(/\n\n/)
    .map((block) => block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n'))
    .filter(Boolean)
    .map((d) => JSON.parse(d));
}
