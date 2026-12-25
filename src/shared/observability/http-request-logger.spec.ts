import { EventEmitter } from 'node:events';
import { createHttpRequestLogger, safeRouteTemplate } from './http-request-logger';

describe('privacy-safe HTTP logging', () => {
  it('generates correlation and logs only route metadata, once', () => {
    const emit = jest.fn(), setHeader = jest.fn(), next = jest.fn();
    const response = Object.assign(new EventEmitter(), { statusCode: 403, writableFinished: true, setHeader });
    const request = {
      method: 'GET',
      route: { path: '/api/service/documents/download' },
      url: '/api/service/documents/download?token=DO_NOT_LOG',
      headers: { authorization: 'Bearer DO_NOT_LOG' },
      body: { pan: 'DO_NOT_LOG' },
    };
    createHttpRequestLogger(emit)(request as never, response as never, next);
    response.emit('finish'); response.emit('close');
    expect(next).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledTimes(1);
    const event = emit.mock.calls[0][0];
    expect(event).toMatchObject({ event: 'http_request', route: '/api/service/documents/download', status: 403 });
    expect(setHeader).toHaveBeenCalledWith('x-request-id', event.requestId);
    expect(JSON.stringify(event)).not.toContain('DO_NOT_LOG');
    expect(Object.keys(event).sort()).toEqual(['aborted','durationMs','event','method','requestId','route','status']);
  });
  it('does not fall back to a sensitive path',()=> {
    expect(safeRouteTemplate(undefined)).toBe('unmatched_or_static');
    expect(safeRouteTemplate('/reset?token=secret')).toBe('unmatched_or_static');
  });
});

