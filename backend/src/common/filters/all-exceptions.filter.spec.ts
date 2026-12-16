import { BadRequestException, ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { AllExceptionsFilter, toErrorBody, tooManyRequestsMessage } from './all-exceptions.filter';

beforeAll(() => jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined));
import { mapAiError } from '../../ai/ai-client.service';

describe('error shape', () => {
  it('normalises Nest HTTP exceptions', () => {
    expect(toErrorBody(new NotFoundException('Task not found'))).toEqual({ statusCode: 404, message: 'Task not found', error: 'Not Found' });
    expect(toErrorBody(new BadRequestException(['a', 'b']))).toEqual({ statusCode: 400, message: ['a', 'b'], error: 'Bad Request' });
    expect(toErrorBody(new ConflictException())).toEqual({ statusCode: 409, message: 'Conflict', error: 'Conflict' });
    expect(toErrorBody(new HttpException('plain', 418))).toEqual({ statusCode: 418, message: 'plain', error: "I'm a Teapot" });
    expect(toErrorBody(new HttpException({ statusCode: 503, message: 'AI is not configured', error: 'AI_DISABLED' }, 503))).toEqual({
      statusCode: 503, message: 'AI is not configured', error: 'AI_DISABLED',
    });
  });

  it('maps body-parser errors and hides unknown errors', () => {
    expect(toErrorBody({ status: 400, type: 'entity.parse.failed', message: 'Unexpected token' })).toEqual({ statusCode: 400, message: 'Malformed JSON body', error: 'Bad Request' });
    expect(toErrorBody({ status: 413, type: 'entity.too.large' }).statusCode).toBe(413);
    expect(toErrorBody(new Error('secret db detail'))).toEqual({ statusCode: 500, message: 'Internal server error', error: 'Internal Server Error' });
    expect(toErrorBody(null).statusCode).toBe(500);
  });

  it('writes the body through the filter', () => {
    const json = jest.fn();
    const status = jest.fn(() => ({ json }));
    const res = { headersSent: false, status, end: jest.fn() };
    const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ method: 'GET', url: '/x' }) }) } as never;
    new AllExceptionsFilter().catch(new NotFoundException('Nope'), host);
    expect(status).toHaveBeenCalledWith(404);
    expect(json).toHaveBeenCalledWith({ statusCode: 404, message: 'Nope', error: 'Not Found' });
  });

  it('only ends a response whose headers were already sent', () => {
    const res = { headersSent: true, status: jest.fn(), end: jest.fn() };
    const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({}) }) } as never;
    new AllExceptionsFilter().catch(new Error('boom'), host);
    expect(res.status).not.toHaveBeenCalled();
    expect(res.end).toHaveBeenCalled();
  });
});

describe('mapAiError', () => {
  const body = (s: number, b: unknown) => mapAiError(s, JSON.stringify(b)).getResponse();
  it('keeps the AI service status and error code', () => {
    expect(body(404, { detail: { error: 'NOT_FOUND', message: 'Prospect not found' } })).toEqual({ statusCode: 404, message: 'Prospect not found', error: 'NOT_FOUND' });
    expect(body(502, { detail: { error: 'AI_FAILED', message: 'Provider error' } })).toEqual({ statusCode: 502, message: 'Provider error', error: 'AI_FAILED' });
  });
  it('maps AI_DISABLED to the canonical 503 body', () => {
    expect(body(503, { detail: { error: 'AI_DISABLED', message: 'x' } })).toEqual({ statusCode: 503, message: 'AI is not configured', error: 'AI_DISABLED' });
  });
  it('maps validation lists, junk and internal-key failures', () => {
    expect(body(422, { detail: [{ loc: ['body', 'taskId'], msg: 'field required' }] })).toEqual({ statusCode: 422, message: ['body.taskId: field required'], error: 'AI_INVALID_REQUEST' });
    expect(mapAiError(500, '<html>').getResponse()).toEqual({ statusCode: 500, message: 'The AI service failed to answer', error: 'AI_FAILED' });
    expect(mapAiError(401, '{"detail":{"error":"UNAUTHORIZED","message":"bad key"}}').getStatus()).toBe(502);
    expect(mapAiError(401, '{"detail":{"error":"SESSION_EXPIRED","message":"expired"}}').getStatus()).toBe(401);
  });
});

describe('framework errors keep contract messages (Round 13)', () => {
  it('maps body-parser errors that Nest wrapped in an HttpException (as its Express adapter does)', () => {
    const parse = Object.assign(new SyntaxError('Expected property name'), { status: 400, type: 'entity.parse.failed' });
    expect(toErrorBody(new BadRequestException(parse.message, { cause: parse }))).toEqual({ statusCode: 400, message: 'Malformed JSON body', error: 'Bad Request' });
    const big = Object.assign(new Error('request entity too large'), { status: 413, type: 'entity.too.large' });
    expect(toErrorBody(new HttpException(big.message, 413, { cause: big }))).toEqual({ statusCode: 413, message: 'Request body is too large', error: 'Payload Too Large' });
    expect(toErrorBody({ status: 413, type: 'entity.too.large', message: 'request entity too large' }).message).toBe('Request body is too large');
  });

  it('words the rate-limit message for people', () => {
    expect(tooManyRequestsMessage(1)).toBe('Too many requests. Try again in 1 second.');
    expect(tooManyRequestsMessage(42)).toBe('Too many requests. Try again in 42 seconds.');
  });
});
