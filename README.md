# cf_ai_explainmyerror

AI-powered debugging assistant on **Cloudflare**.

- **LLM**: Workers AI `@cf/meta/llama-3.3-70b-instruct-fp8-fast`
- **Coordination**: Cloudflare Worker
- **User Input**: Web chat UI (served by the Worker)
- **Memory/State**: Durable Object per session

## Demo
- Local: `npm run dev` then open http://localhost:8787
- Deploy: `npm run deploy` then use the Workers URL

## Features
- Explain errors in clear steps
- Provide minimal fix snippets
- Keep short session memory with Durable Objects
- Clear memory on demand

## Run locally
```bash
npm install
npx wrangler dev
