# ecb-fx-rates-frankfurter-mcp

Live European Central Bank daily reference exchange rates, currency conversion, historical FX lookups, and multi-day rate time series from the Frankfurter API over Model Context Protocol (MCP). Finance teams, treasury analysts, and accounting tools can query official ECB rates back to 1999 with zero API keys and zero sign-up. It works out of the box.

## Hosted endpoint

Point any Streamable HTTP MCP client at the free hosted Cloudflare Worker endpoint.

```text
https://ecb-fx-rates-frankfurter-mcp.lipmichal.workers.dev/mcp
```

## Available tools

| Tool | Purpose |
| --- | --- |
| `get_latest_rates` | Fetch the latest ECB daily reference exchange rates for any base currency and optional target symbols |
| `convert_currency` | Convert a numeric amount between two ISO 4217 currencies using the latest or a historical ECB rate |
| `get_historical_rate` | Look up ECB reference exchange rates for any date from 1999-01-04 onward |
| `get_rate_timeseries` | Retrieve daily FX time series across a date range with min, max, average, and percent change statistics |
| `list_currencies` | List all currencies published by the ECB Frankfurter API with optional code or name filtering |

## Client configuration

Add the remote URL to Claude Desktop, Cursor, or VS Code MCP settings.

```json
{
  "mcpServers": {
    "ecb-fx-rates-frankfurter": {
      "url": "https://ecb-fx-rates-frankfurter-mcp.lipmichal.workers.dev/mcp"
    }
  }
}
```

## Run locally over stdio

You can also run the server locally on Node 20 or newer over stdio.

```bash
npm install
npm run build
npm start
```

## Compliance and reliability

Every upstream call hits `api.frankfurter.dev/v1` with a clear `User-Agent` header and automatic retry on transient network or 5xx failures. Cloudflare edge caching applies only to HTTP 2xx responses, so upstream errors don't stick in cache. All five tools declare read-only, non-destructive, idempotent, open-world annotations, and the Worker negotiates protocol version `2026-07-28` cleanly down to the SDK version.

## More MCP Servers and Readiness Check

This server belongs to the public MCP directory maintained by MCPStamp and Zovo.

- [Free live-data MCP directory](https://www.mcpstamp.com/free-servers/) with hosted keyless endpoints and client setup guides.
- [Free MCP readiness checker](https://www.mcpstamp.com/check/) to score any MCP server for Claude, ChatGPT, and registry submission.
- [MCP Readiness Audit ($490)](https://www.mcpstamp.com/services/#audit) for teams shipping a production server who want a hands-on security, schema, and store review.
- [Zovo Pro MCP Bundle ($39 one-time)](https://mcp.zovo.one/buy/bundle?src=gh.ecb-fx-rates-frankfurter-mcp) with hosted commercial servers and priority endpoints.
