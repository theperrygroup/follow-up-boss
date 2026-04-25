# Tech Context

**Codename:** Hephaestus

## Confirmed Stack
| Layer        | Choice          | Notes                        |
|--------------|-----------------|------------------------------|
| Runtime      | Node.js LTS     |                              |
| Framework    | Express.js      |                              |
| Frontend     | React           |                              |
| ORM          | Prisma          |                              |
| Database     | PostgreSQL      | Running in Docker container  |
| Auth         | [JWT / Session] | Decide and fill in           |
| Logger       | Pino            |                              |
| Validation   | Zod             |                              |
| HTTP Client  | Axios           | Configured per service       |
| Infra        | Docker + VPS    | Hostinger, Cloudflare DNS    |

## Package Manager
npm (do not switch to pnpm/yarn mid-project without updating this)

## Environment Files
- .env.local → local dev
- .env.production → prod (never committed to git)
- .env.example → committed, all keys no values

## Key Architectural Decisions
[Cursor will read this to avoid re-suggesting things already decided. Fill in as you go.]
See decisions.md for full log.
