# Fieldwise

A focused, responsive AI chat interface for agriculture. Ask about crops, soil, irrigation, pests, plant health, and farming practices.

## Run locally

1. Install Node.js 18.18 or newer.
2. Set `GEMINI_API_KEY` (or `API_KEY`) in the server environment, or create a local `.env` file containing `GEMINI_API_KEY=your-key`. `.env` is ignored by Git. Keep the key on the server; do not place it in browser code or split/obfuscate it.
3. Optionally set `GEMINI_MODEL` (defaults to `gemini-3.5-flash-lite`) and `PORT` (defaults to `3000`).
4. Run `npm start` from the project folder and open `http://127.0.0.1:3000`. Do not open `index.html` directly or use VS Code Live Server; those do not provide the `/api/chat` endpoint.

The chat uses the Gemini `generateContent` API with `gemini-3.5-flash-lite` by default. Its server-side system instruction limits answers to directly agriculture-related topics, with a fixed refusal for unrelated requests. Without a server key, the interface loads and displays a configuration error when a message is sent.

If an API key has been shared in chat, source code, or a screenshot, revoke it and create a replacement before using the app.

The HTML loads its CSS and JavaScript with relative paths. GitHub Pages can host the static interface, but it cannot run this Node `/api/chat` endpoint. The app expects the API on the same origin, so deploy the app and server together or provide a same-origin reverse proxy to a separately hosted server. Never put the Gemini key in browser code.

## Accounts and chat sync

Fieldwise uses Supabase Auth for passwordless email OTP login. The lowercased authenticated email is stored as the `username` in `fieldwise_users`, with `password_hash` set to `email_otp`; chat history is loaded from Supabase on each session and synced when it changes. Supabase Auth manages the persisted session, and the login theme follows the device's light/dark preference by default.

The browser uses the Supabase publishable key, so configure Row Level Security to restrict each user's row to their authenticated email.
