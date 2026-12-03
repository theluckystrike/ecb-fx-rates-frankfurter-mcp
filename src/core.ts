// Core Frankfurter ECB FX API logic shared by the Cloudflare Worker and local stdio transport.
import type { FetchText } from './types.js';

export const REPO = 'ecb-fx-rates-frankfurter-mcp';
export const FRANKFURTER_API_BASE = 'https://api.frankfurter.dev/v1';
export const MIN_ECB_DATE = '1999-01-04';
export const FREE_SERVERS_URL = 'https://www.mcpstamp.com/free-servers/';
export const CHECK_URL = 'https://www.mcpstamp.com/check/';
export const SERVICES_URL = 'https://www.mcpstamp.com/services/#audit';
export const BUNDLE_URL = `https://mcp.zovo.one/buy/bundle?src=gh.${REPO}`;

export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InputError';
  }
}

interface FrankfurterRatesResponse {
  amount: number;
  base: string;
  date: string;
  rates: Record<string, number>;
}

interface FrankfurterTimeseriesResponse {
  amount: number;
  base: string;
  start_date: string;
  end_date: string;
  rates: Record<string, Record<string, number>>;
}

export function normalizeCurrency(code: string, fieldName = 'currency'): string {
  const clean = code.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(clean)) {
    throw new InputError(`Invalid ${fieldName} "${code}". Provide a 3-letter ISO 4217 code such as EUR, USD, GBP, or JPY.`);
  }
  return clean;
}

export function normalizeSymbols(symbols: string[] | string | undefined, base: string): string[] | undefined {
  if (symbols === undefined) return undefined;
  const raw = Array.isArray(symbols) ? symbols : symbols.split(',');
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const code = normalizeCurrency(trimmed, 'symbol');
    if (code !== base && !seen.has(code)) {
      seen.add(code);
      cleaned.push(code);
    }
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

export function normalizeDate(dateStr: string, fieldName = 'date'): string {
  const clean = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    throw new InputError(`Invalid ${fieldName} "${dateStr}". Use YYYY-MM-DD format (e.g. "2024-06-15").`);
  }
  const [y, m, d] = clean.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw new InputError(`Invalid calendar ${fieldName} "${dateStr}".`);
  }
  if (clean < MIN_ECB_DATE) {
    throw new InputError(`ECB reference rates start on ${MIN_ECB_DATE}. Requested ${fieldName} "${clean}" is earlier.`);
  }
  return clean;
}

function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

function parseJson<T>(raw: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error('Upstream Frankfurter API returned invalid JSON.');
  }
}

export async function getLatestRates(
  fetchText: FetchText,
  args: { base?: string; symbols?: string[] | string }
) {
  const base = args.base ? normalizeCurrency(args.base, 'base') : 'EUR';
  const symbols = normalizeSymbols(args.symbols, base);

  const params = new URLSearchParams({ base });
  if (symbols) params.set('symbols', symbols.join(','));

  const url = `${FRANKFURTER_API_BASE}/latest?${params.toString()}`;
  const data = parseJson<FrankfurterRatesResponse>(await fetchText(url, { cacheTtl: 1800 }));
  const count = Object.keys(data.rates ?? {}).length;

  return {
    base: data.base,
    date: data.date,
    amount: data.amount,
    rates: data.rates,
    currency_count: count,
    source: 'European Central Bank via Frankfurter API',
    summary: `Latest ECB reference rates for 1 ${data.base} as of ${data.date} (${count} currencies).`,
  };
}

export async function convertCurrency(
  fetchText: FetchText,
  args: { amount: number; from: string; to: string; date?: string }
) {
  if (!Number.isFinite(args.amount) || args.amount <= 0) {
    throw new InputError('amount must be a positive finite number.');
  }
  const from = normalizeCurrency(args.from, 'from');
  const to = normalizeCurrency(args.to, 'to');
  const date = args.date ? normalizeDate(args.date, 'date') : undefined;

  if (from === to) {
    const rounded = round6(args.amount);
    return {
      amount: args.amount,
      from,
      to,
      date: date ?? 'latest',
      unit_rate: 1,
      converted_amount: rounded,
      source: 'European Central Bank via Frankfurter API',
      summary: `${args.amount} ${from} equals ${rounded} ${to} (1:1 same-currency conversion).`,
    };
  }

  const endpoint = date ? `${FRANKFURTER_API_BASE}/${date}` : `${FRANKFURTER_API_BASE}/latest`;
  const params = new URLSearchParams({ base: from, symbols: to });
  const url = `${endpoint}?${params.toString()}`;
  const data = parseJson<FrankfurterRatesResponse>(
    await fetchText(url, { cacheTtl: date ? 86400 : 1800 })
  );

  const unitRate = data.rates?.[to];
  if (typeof unitRate !== 'number' || !Number.isFinite(unitRate)) {
    throw new Error(`No ECB reference rate returned for ${from} to ${to}.`);
  }
  const converted = round6(args.amount * unitRate);

  return {
    amount: args.amount,
    from: data.base,
    to,
    date: data.date,
    unit_rate: unitRate,
    converted_amount: converted,
    source: 'European Central Bank via Frankfurter API',
    summary: `${args.amount} ${data.base} = ${converted} ${to} at ECB rate ${unitRate} (${data.date}).`,
  };
}

export async function getHistoricalRate(
  fetchText: FetchText,
  args: { date: string; base?: string; symbols?: string[] | string }
) {
  const date = normalizeDate(args.date, 'date');
  const base = args.base ? normalizeCurrency(args.base, 'base') : 'EUR';
  const symbols = normalizeSymbols(args.symbols, base);

  const params = new URLSearchParams({ base });
  if (symbols) params.set('symbols', symbols.join(','));

  const url = `${FRANKFURTER_API_BASE}/${date}?${params.toString()}`;
  const data = parseJson<FrankfurterRatesResponse>(await fetchText(url, { cacheTtl: 86400 }));
  const count = Object.keys(data.rates ?? {}).length;

  return {
    requested_date: date,
    effective_date: data.date,
    base: data.base,
    amount: data.amount,
    rates: data.rates,
    currency_count: count,
    source: 'European Central Bank via Frankfurter API',
    summary: `ECB reference rates for 1 ${data.base} on ${data.date} (requested ${date}, ${count} currencies).`,
  };
}

export async function getRateTimeseries(
  fetchText: FetchText,
  args: { start_date: string; end_date?: string; base?: string; symbols?: string[] | string }
) {
  const startDate = normalizeDate(args.start_date, 'start_date');
  const endDate = args.end_date ? normalizeDate(args.end_date, 'end_date') : undefined;
  if (endDate && startDate > endDate) {
    throw new InputError(`start_date (${startDate}) must be on or before end_date (${endDate}).`);
  }

  const base = args.base ? normalizeCurrency(args.base, 'base') : 'EUR';
  const symbols = normalizeSymbols(args.symbols, base);

  const range = endDate ? `${startDate}..${endDate}` : `${startDate}..`;
  const params = new URLSearchParams({ base });
  if (symbols) params.set('symbols', symbols.join(','));

  const url = `${FRANKFURTER_API_BASE}/${range}?${params.toString()}`;
  const data = parseJson<FrankfurterTimeseriesResponse>(
    await fetchText(url, { cacheTtl: endDate ? 86400 : 1800 })
  );

  const dates = Object.keys(data.rates ?? {}).sort();
  const series = dates.map((d) => ({ date: d, rates: data.rates[d] }));

  // Compute summary stats per currency for up to 10 currencies
  const currencyCodes = Array.from(
    new Set(dates.flatMap((d) => Object.keys(data.rates[d] ?? {})))
  ).sort();

  const stats: Record<
    string,
    {
      start_rate: number;
      end_rate: number;
      min_rate: number;
      max_rate: number;
      avg_rate: number;
      change_pct: number;
      observations: number;
    }
  > = {};

  for (const code of currencyCodes.slice(0, 10)) {
    const vals = dates
      .map((d) => data.rates[d]?.[code])
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (vals.length === 0) continue;
    const startRate = vals[0];
    const endRate = vals[vals.length - 1];
    const minRate = Math.min(...vals);
    const maxRate = Math.max(...vals);
    const avgRate = round6(vals.reduce((a, b) => a + b, 0) / vals.length);
    const changePct = startRate !== 0 ? Math.round(((endRate - startRate) / startRate) * 10000) / 100 : 0;
    stats[code] = {
      start_rate: startRate,
      end_rate: endRate,
      min_rate: minRate,
      max_rate: maxRate,
      avg_rate: avgRate,
      change_pct: changePct,
      observations: vals.length,
    };
  }

  return {
    base: data.base,
    start_date: data.start_date,
    end_date: data.end_date,
    trading_days: dates.length,
    currencies: currencyCodes,
    stats,
    series,
    source: 'European Central Bank via Frankfurter API',
    summary: `ECB FX timeseries for ${data.base} from ${data.start_date} to ${data.end_date} across ${dates.length} trading days (${currencyCodes.length} currencies).`,
  };
}

export async function listCurrencies(fetchText: FetchText, args: { query?: string } = {}) {
  const url = `${FRANKFURTER_API_BASE}/currencies`;
  const data = parseJson<Record<string, string>>(await fetchText(url, { cacheTtl: 86400 }));
  const q = args.query?.trim().toLowerCase() ?? '';

  const entries = Object.entries(data)
    .map(([code, name]) => ({ code, name }))
    .filter((item) => !q || item.code.toLowerCase().includes(q) || item.name.toLowerCase().includes(q))
    .sort((a, b) => a.code.localeCompare(b.code));

  return {
    total_supported: Object.keys(data).length,
    matched: entries.length,
    currencies: entries,
    source: 'European Central Bank via Frankfurter API',
    summary: q
      ? `Found ${entries.length} ECB-supported currencies matching "${args.query}" (out of ${Object.keys(data).length} total).`
      : `Listed all ${entries.length} currencies supported by the European Central Bank Frankfurter API.`,
  };
}
