// Tool registry shared by the stdio and Cloudflare Worker entries.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  convertCurrency,
  getHistoricalRate,
  getLatestRates,
  getRateTimeseries,
  InputError,
  listCurrencies,
  REPO,
} from './core.js';
import type { FetchText } from './types.js';

export const VERSION = '1.0.0';

export const META = {
  alias: 'ecb-fx-rates-frankfurter',
  metaDescription:
    'Live European Central Bank daily reference FX rates, currency conversion, historical lookups, and exchange rate time series over MCP.',
  intro:
    'Live European Central Bank daily reference exchange rates, currency conversion, historical FX records, and time series from the Frankfurter API.',
};

export const TOOL_INFO = [
  {
    name: 'get_latest_rates',
    blurb: 'Fetch the latest European Central Bank daily reference exchange rates for any base currency and optional target currencies.',
  },
  {
    name: 'convert_currency',
    blurb: 'Convert an amount between two currencies using the latest or historical European Central Bank reference exchange rate.',
  },
  {
    name: 'get_historical_rate',
    blurb: 'Look up European Central Bank reference exchange rates for any historical business day from 1999-01-04 onward.',
  },
  {
    name: 'get_rate_timeseries',
    blurb: 'Retrieve daily European Central Bank exchange rate time series across a date range with min, max, average, and percent change statistics.',
  },
  {
    name: 'list_currencies',
    blurb: 'List all ISO 4217 currencies published by the European Central Bank Frankfurter API with optional keyword filtering.',
  },
];

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

function ok(data: Record<string, unknown> & { summary: string }) {
  return {
    content: [{ type: 'text' as const, text: `${data.summary}\n\n${JSON.stringify(data, null, 2)}` }],
    structuredContent: data,
  };
}

function fail(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  return {
    isError: true,
    content: [{ type: 'text' as const, text: `${e instanceof InputError ? 'Error' : 'Upstream Frankfurter API error'}: ${msg}` }],
  };
}

const wrap = <A>(fn: (a: A) => Promise<Record<string, unknown> & { summary: string }>) => async (a: A) => {
  try {
    return ok(await fn(a));
  } catch (e) {
    return fail(e);
  }
};

export function createServer(fetchText: FetchText): McpServer {
  const server = new McpServer({ name: REPO, version: VERSION });

  server.registerTool(
    'get_latest_rates',
    {
      title: 'Get latest ECB exchange rates',
      description:
        'Fetch the latest European Central Bank daily reference exchange rates from the Frankfurter API. Defaults to base currency EUR and all supported target currencies.',
      inputSchema: {
        base: z.string().length(3).optional().describe('3-letter ISO 4217 base currency code (e.g. "EUR", "USD", "GBP"). Default "EUR".'),
        symbols: z
          .union([z.array(z.string().length(3)), z.string()])
          .optional()
          .describe('Optional list or comma-separated string of target 3-letter ISO currency codes (e.g. ["USD","GBP"] or "USD,GBP").'),
      },
      annotations: { title: 'Get latest ECB exchange rates', ...RO },
    },
    wrap((a: any) => getLatestRates(fetchText, a))
  );

  server.registerTool(
    'convert_currency',
    {
      title: 'Convert currency using ECB rates',
      description:
        'Convert a numeric amount from one currency to another using the latest or a historical European Central Bank reference exchange rate.',
      inputSchema: {
        amount: z.number().positive().describe('Positive amount to convert (e.g. 250 or 1000.5).'),
        from: z.string().length(3).describe('Source 3-letter ISO 4217 currency code (e.g. "USD").'),
        to: z.string().length(3).describe('Target 3-letter ISO 4217 currency code (e.g. "EUR").'),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe('Optional historical date in YYYY-MM-DD format (1999-01-04 or later). Omit for latest rate.'),
      },
      annotations: { title: 'Convert currency using ECB rates', ...RO },
    },
    wrap((a: any) => convertCurrency(fetchText, a))
  );

  server.registerTool(
    'get_historical_rate',
    {
      title: 'Get historical ECB exchange rates',
      description:
        'Look up European Central Bank daily reference exchange rates for a specific historical date (YYYY-MM-DD, starting from 1999-01-04). Weekends and holidays resolve to the prior ECB business day.',
      inputSchema: {
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Historical date in YYYY-MM-DD format (e.g. "2024-06-15").'),
        base: z.string().length(3).optional().describe('3-letter ISO 4217 base currency code. Default "EUR".'),
        symbols: z
          .union([z.array(z.string().length(3)), z.string()])
          .optional()
          .describe('Optional list or comma-separated string of target currency codes.'),
      },
      annotations: { title: 'Get historical ECB exchange rates', ...RO },
    },
    wrap((a: any) => getHistoricalRate(fetchText, a))
  );

  server.registerTool(
    'get_rate_timeseries',
    {
      title: 'Get ECB FX rate time series',
      description:
        'Retrieve daily European Central Bank reference exchange rates across a date range, including computed min, max, average, and percent change statistics.',
      inputSchema: {
        start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Start date in YYYY-MM-DD format (1999-01-04 or later).'),
        end_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe('Optional end date in YYYY-MM-DD format. Omit to query through the latest ECB rate.'),
        base: z.string().length(3).optional().describe('3-letter ISO 4217 base currency code. Default "EUR".'),
        symbols: z
          .union([z.array(z.string().length(3)), z.string()])
          .optional()
          .describe('Optional list or comma-separated string of target currency codes.'),
      },
      annotations: { title: 'Get ECB FX rate time series', ...RO },
    },
    wrap((a: any) => getRateTimeseries(fetchText, a))
  );

  server.registerTool(
    'list_currencies',
    {
      title: 'List ECB supported currencies',
      description:
        'List all ISO 4217 currencies supported by the European Central Bank Frankfurter API, with optional substring filter by code or name.',
      inputSchema: {
        query: z.string().optional().describe('Optional filter string matched against currency code or name (e.g. "dollar" or "CHF").'),
      },
      annotations: { title: 'List ECB supported currencies', ...RO },
    },
    wrap((a: any) => listCurrencies(fetchText, a))
  );

  return server;
}
