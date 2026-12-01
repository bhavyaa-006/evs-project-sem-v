# ZEN Control frontend

React 18, TypeScript, Vite, Tailwind CSS and Recharts dashboard for the FastAPI water tap monitor.

```bash
npm install
cp .env.example .env
npm run dev
```

`.env.example` configures direct API and WebSocket connections. Vite also proxies `/api` and `/ws` to localhost:8000, so relative URLs work when `VITE_API_URL` and `VITE_WS_URL` are blank. The API uses `/api/v1`; the node stream is `/ws/devices/{device_id}`.

`npm run build` runs the TypeScript project check and creates the production Vite build. The frontend consumes the shared discriminated event union in `src/types/telemetry.ts`. ESP32 simulation mode closes the live socket and pauses fallback polling; turning simulation off re-fetches the device, summary, telemetry, faults and usage cycles in parallel.
