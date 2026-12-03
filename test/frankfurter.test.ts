import { describe, it, expect } from 'vitest';
import {
  convertCurrency,
  getHistoricalRate,
  getLatestRates,
  getRateTimeseries,
  InputError,
  listCurrencies,
  normalizeCurrency,
  normalizeDate,
  normalizeSymbols,
  REPO,
} from '../src/core.js';
import worker, { normalizeProtocolVersion } from '../src/worker.js';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js';
import type { FetchText } from '../src/types.js';

const mockFetch = (payload: unknown, capture?: { url: string; cacheTtl?: number }): FetchText => {
  return async (url: string, opts) => {
    if (capture) {
      capture.url = url;
      capture.cacheTtl = opts?.cacheTtl;
    }
    return typeof payload === 'string' ? payload : JSON.stringify(payload);
  };
};

describe('ecb-fx-rates-frankfurter-mcp core', () => {
  it('normalizes currency codes and rejects invalid inputs', () => {
    expect(normalizeCurrency(' usd ')).toBe('USD');
    expect(normalizeCurrency('eur')).toBe('EUR');
    expect(() => normalizeCurrency('US')).toThrow(InputError);
    expect(() => normalizeCurrency('123')).toThrow(InputError);
  });

  it('normalizes symbol arrays and strings while stripping duplicates and base currency', () => {
    expect(normalizeSymbols(['usd', 'GBP', 'EUR', 'USD'], 'EUR')).toEqual(['USD', 'GBP']);
    expect(normalizeSymbols('chf, jpy, eur', 'EUR')).toEqual(['CHF', 'JPY']);
    expect(normalizeSymbols(['EUR'], 'EUR')).toBeUndefined();
  });

  it('validates dates and enforces the 1999-01-04 ECB start date', () => {
    expect(normalizeDate('2024-06-15')).toBe('2024-06-15');
    expect(() => normalizeDate('2024-02-30')).toThrow(InputError);
    expect(() => normalizeDate('1998-12-31')).toThrow(InputError);
    expect(() => normalizeDate('06/15/2024')).toThrow(InputError);
  });

  it('fetches latest ECB rates with base and symbols', async () => {
    const cap = { url: '', cacheTtl: 0 };
    const res = await getLatestRates(
      mockFetch({ amount: 1, base: 'USD', date: '2026-12-02', rates: { EUR: 0.9211, GBP: 0.7681 } }, cap),
      { base: 'usd', symbols: ['eur', 'gbp'] }
    );
    expect(cap.url).toBe('https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR%2CGBP');
    expect(cap.cacheTtl).toBe(1800);
    expect(res.base).toBe('USD');
    expect(res.currency_count).toBe(2);
    expect(res.rates.EUR).toBe(0.9211);
    expect(res.summary).toContain('USD');
  });

  it('converts currency using latest or historical ECB rate', async () => {
    const cap = { url: '', cacheTtl: 0 };
    const res = await convertCurrency(
      mockFetch({ amount: 1, base: 'USD', date: '2024-01-05', rates: { EUR: 0.91567 } }, cap),
      { amount: 250, from: 'usd', to: 'eur', date: '2024-01-05' }
    );
    expect(cap.url).toBe('https://api.frankfurter.dev/v1/2024-01-05?base=USD&symbols=EUR');
    expect(cap.cacheTtl).toBe(86400);
    expect(res.unit_rate).toBe(0.91567);
    expect(res.converted_amount).toBe(228.9175);
  });

  it('handles same-currency conversion without upstream call and rejects non-positive amount', async () => {
    let called = false;
    const fetcher: FetchText = async () => {
      called = true;
      return '{}';
    };
    const res = await convertCurrency(fetcher, { amount: 100, from: 'EUR', to: 'eur' });
    expect(called).toBe(false);
    expect(res.unit_rate).toBe(1);
    expect(res.converted_amount).toBe(100);
    await expect(convertCurrency(fetcher, { amount: 0, from: 'USD', to: 'EUR' })).rejects.toThrow(InputError);
  });

  it('fetches historical ECB rates for a specific date', async () => {
    const cap = { url: '', cacheTtl: 0 };
    const res = await getHistoricalRate(
      mockFetch({ amount: 1, base: 'EUR', date: '2024-06-14', rates: { USD: 1.0695, JPY: 168.12 } }, cap),
      { date: '2024-06-15', symbols: 'USD,JPY' }
    );
    expect(cap.url).toBe('https://api.frankfurter.dev/v1/2024-06-15?base=EUR&symbols=USD%2CJPY');
    expect(cap.cacheTtl).toBe(86400);
    expect(res.requested_date).toBe('2024-06-15');
    expect(res.effective_date).toBe('2024-06-14');
    expect(res.rates.JPY).toBe(168.12);
  });

  it('fetches rate timeseries and computes summary stats', async () => {
    const cap = { url: '', cacheTtl: 0 };
    const res = await getRateTimeseries(
      mockFetch(
        {
          amount: 1,
          base: 'USD',
          start_date: '2024-01-02',
          end_date: '2024-01-04',
          rates: {
            '2024-01-02': { EUR: 0.90 },
            '2024-01-03': { EUR: 0.95 },
            '2024-01-04': { EUR: 0.99 },
          },
        },
        cap
      ),
      { start_date: '2024-01-02', end_date: '2024-01-04', base: 'USD', symbols: ['EUR'] }
    );
    expect(cap.url).toBe('https://api.frankfurter.dev/v1/2024-01-02..2024-01-04?base=USD&symbols=EUR');
    expect(res.trading_days).toBe(3);
    expect(res.stats.EUR.start_rate).toBe(0.9);
    expect(res.stats.EUR.end_rate).toBe(0.99);
    expect(res.stats.EUR.min_rate).toBe(0.9);
    expect(res.stats.EUR.max_rate).toBe(0.99);
    expect(res.stats.EUR.change_pct).toBe(10);
  });

  it('rejects inverted timeseries date ranges', async () => {
    await expect(
      getRateTimeseries(mockFetch({}), { start_date: '2024-05-10', end_date: '2024-05-01' })
    ).rejects.toThrow(InputError);
  });

  it('lists and filters ECB supported currencies', async () => {
    const payload = { EUR: 'Euro', USD: 'United States Dollar', CAD: 'Canadian Dollar', JPY: 'Japanese Yen' };
    const all = await listCurrencies(mockFetch(payload));
    expect(all.total_supported).toBe(4);
    expect(all.matched).toBe(4);
    const filtered = await listCurrencies(mockFetch(payload), { query: 'dollar' });
    expect(filtered.matched).toBe(2);
    expect(filtered.currencies.map((c) => c.code)).toEqual(['CAD', 'USD']);
  });
});

describe('ecb-fx-rates-frankfurter-mcp worker', () => {
  it('clamps future protocol version 2026-07-28 to SDK latest', () => {
    const req = new Request('https://example.workers.dev/mcp', {
      method: 'POST',
      headers: { 'mcp-protocol-version': '2026-07-28' },
    });
    const norm = normalizeProtocolVersion(req);
    expect(norm.headers.get('mcp-protocol-version')).toBe(LATEST_PROTOCOL_VERSION);
  });

  it('serves /health, /, and rejects GET /mcp with 405', async () => {
    const healthRes = await worker.fetch(new Request('https://example.workers.dev/health'));
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; name: string };
    expect(health.ok).toBe(true);
    expect(health.name).toBe(REPO);

    const homeRes = await worker.fetch(new Request('https://example.workers.dev/'));
    expect(homeRes.status).toBe(200);
    expect(await homeRes.text()).toContain(REPO);

    const getMcpRes = await worker.fetch(new Request('https://example.workers.dev/mcp'));
    expect(getMcpRes.status).toBe(405);
  });

  it('handles MCP initialize and tools/list with Grade A annotations', async () => {
    const initRes = await worker.fetch(
      new Request('https://example.workers.dev/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2026-07-28',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2026-07-28',
            capabilities: {},
            clientInfo: { name: 'vitest', version: '1.0.0' },
          },
        }),
      })
    );
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as { result: { serverInfo: { name: string } } };
    expect(initJson.result.serverInfo.name).toBe(REPO);

    const listRes = await worker.fetch(
      new Request('https://example.workers.dev/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2026-07-28',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
      })
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      result: {
        tools: Array<{
          name: string;
          annotations?: {
            readOnlyHint?: boolean;
            destructiveHint?: boolean;
            idempotentHint?: boolean;
            openWorldHint?: boolean;
          };
        }>;
      };
    };
    const tools = listJson.result.tools;
    expect(tools).toHaveLength(5);
    expect(tools.map((t) => t.name)).toEqual([
      'get_latest_rates',
      'convert_currency',
      'get_historical_rate',
      'get_rate_timeseries',
      'list_currencies',
    ]);
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.destructiveHint).toBe(false);
      expect(t.annotations?.idempotentHint).toBe(true);
      expect(t.annotations?.openWorldHint).toBe(true);
    }
  });
});
