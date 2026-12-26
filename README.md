# NutriTrack AI

A full-stack AI-powered nutrition, activity, and food-spending intelligence platform. Users can log meals via natural language text, compressed meal photos, or manual entry; receive server-side machine learning health scores; sync workouts from Strava; track daily hydration and logging streaks; chat with an AI nutrition coach (NutriBot); generate asynchronous 7-day meal plans; and analyze trends across interactive dashboards.

## System Architecture

The application is structured for local development as separate Next.js and Flask services, and for production deployment as a single Docker container managed by Nginx, Next.js standalone, and Gunicorn (`gevent` async workers).

```mermaid
flowchart TD
    Client["Client Web Browser"]

    subgraph Container["Single Docker Container (Render / Local Docker)"]
        Nginx["Nginx Reverse Proxy (Port 8080 or PORT)"]
        Health["Nginx /healthz Check"]

        subgraph FrontendTier["Frontend Tier (Port 3000)"]
            NextJS["Next.js 16 Standalone (App Router)"]
            StaticAssets["Immutable Static and Public Assets"]
        end

        subgraph BackendTier["Backend Tier (Port 5000)"]
            Gunicorn["Gunicorn Server (gevent async workers)"]
            Flask["Flask App (14 Blueprints, Pydantic, Compress)"]
            AuthMod["Clerk JWT Middleware (60s TTLCache)"]
            Caches["In-Memory TTLCaches (Nutrition, Plans, Chat Context)"]
            Executor["ThreadPoolExecutor (Async Meal Plan Jobs)"]
            MLModel["Scikit-learn RandomForest (model.pkl)"]
        end
    end

    subgraph External["External Services"]
        Clerk["Clerk Auth and JWKS"]
        MongoDB[("MongoDB Atlas")]
        AI["AI Fallback Chain (Gemini, OpenAI, Grok, Offline Heuristics)"]
        Strava["Strava OAuth and API v3"]
    end

    Client -- "HTTPS" --> Nginx
    Nginx -- "GET /healthz" --> Health
    Nginx -- "GET /_next/static/* and /public/*" --> StaticAssets
    Nginx -- "Page Routes (/)" --> NextJS
    Nginx -- "Rate-Limited 15r/m (/api/analyze, /api/analyze-image, /api/chat)" --> Gunicorn
    Nginx -- "Proxy /api/*" --> Gunicorn

    Gunicorn --> Flask
    Flask --> AuthMod
    AuthMod -- "Verify RS256 JWT or Fetch JWKS" --> Clerk
    Flask --> Caches
    Flask --> Executor
    Flask -- "Predict Smart Score" --> MLModel

    Flask -- "Extraction, Coaching" --> AI
    Executor -- "7-Day Meal Plan Generation" --> AI
    Flask -- "CRUD and Aggregations" --> MongoDB
    Flask -- "OAuth and Activity Sync" --> Strava
```

## Data Flow

The following sequence diagram details how authentication, AI/manual meal logging with ML scoring, asynchronous meal plan generation, Strava workout synchronization, and aggregated analytics move through the stack.

```mermaid
sequenceDiagram
    participant U as User Browser
    participant N as Nginx Proxy
    participant F as Next.js Frontend
    participant B as Flask API
    participant C as Auth and TTL Caches
    participant AI as AI Chain and ML Model
    participant DB as MongoDB
    participant Ext as Clerk and Strava

    Note over U,Ext: 1. Authentication and Dashboard Analytics Flow
    U->>N: GET /dashboard
    N->>F: Proxy page request to port 3000
    F-->>U: Hydrate UI and Clerk session
    U->>N: GET /api/analytics?range=week (Bearer JWT)
    N->>B: Proxy /api/* to port 5000
    B->>C: Check 60s token TTLCache
    alt Cache miss
        C->>Ext: Verify RS256 JWT via PEM key or Clerk JWKS
        Ext-->>C: Return verified user_id (sub)
    end
    B->>DB: Run MongoDB aggregation pipelines on food_logs and activities
    DB-->>B: Daily nutrition, category spend, daily activities
    B-->>U: Gzipped JSON response rendered with Recharts

    Note over U,Ext: 2. Meal Logging and ML Smart Score Flow
    U->>U: Compress photo via Canvas if photo mode (max 1280px JPEG)
    U->>N: POST /api/analyze or /api/analyze-image or /api/food/manual
    N->>B: Enforce 15r/m limit on AI endpoints and proxy
    B->>C: Check 7-day nutrition TTLCache (text mode)
    alt Cache miss and AI mode
        B->>AI: Query Gemini, then OpenAI, then Grok, then Offline Heuristics
        AI-->>B: Structured nutrition JSON (calories, macros, category, cost)
    end
    B->>AI: Run RandomForestRegressor compute_prediction
    AI-->>B: smart_score (0-100), smart_label, smart_advice
    B->>DB: Insert entry into food_logs
    B-->>U: Saved meal record with Smart Score

    Note over U,Ext: 3. Asynchronous 7-Day Meal Plan Generation
    U->>N: POST /api/goals/meal-plan?async=true
    N->>B: Proxy request
    B-->>U: 202 Accepted with job_id
    B->>DB: Read 30-day food_logs average in ThreadPoolExecutor
    B->>AI: Generate 7-day meal plan JSON
    B->>DB: Insert documents into user_goals and meal_plans
    U->>B: Poll GET /api/goals/meal-plan/status/job_id
    B-->>U: Completed 7-day meal plan

    Note over U,Ext: 4. Strava Activity Sync and NutriBot Chat
    U->>B: POST /api/strava/sync
    B->>DB: Load OAuth tokens from connected_apps
    B->>Ext: Fetch last 30 days of activities from Strava API v3
    Ext-->>B: Workout records
    B->>DB: Bulk $in dedup check and insert_many into activities
    B-->>U: Sync count summary
    U->>N: POST /api/chat (Rate-limited 15r/m)
    N->>B: Proxy chat prompt
    B->>C: Read 5-minute chat context TTLCache (or query profile, food_logs, activities)
    B->>AI: Generate markdown coaching reply
    B-->>U: NutriBot response
```

## Project Structure

```text
Nutritrac/
├── .env.example                           # Environment variable template
├── .dockerignore                          # Docker build exclusions
├── Dockerfile                             # 3-stage production build (Node, Python wheels, runtime)
├── nginx.conf                             # Nginx reverse proxy, gzip, static cache, and AI rate limits
├── render.yaml                            # Render single-service Blueprint configuration
├── start.sh                               # Container entrypoint (envsubst, Gunicorn, Next.js, Nginx)
├── backend/
│   ├── gunicorn.conf.py                   # Gunicorn gevent worker configuration
│   ├── requirements.txt                   # Python dependencies
│   ├── run.py                             # Flask entry point for dev and Gunicorn
│   ├── ml/
│   │   ├── model.pkl                      # Pre-trained Random Forest Regressor model
│   │   └── train_model.py                 # Synthetic dataset training script for model.pkl
│   └── app/
│       ├── __init__.py                    # App factory, CORS, Compress, JSON logging, /api/health
│       ├── auth.py                        # Clerk RS256 JWT verification (PEM / JWKS + TTLCache)
│       ├── gemini.py                      # Multi-provider AI client, fallback heuristics, rate limiter, cache
│       ├── mongo_client.py                # Lazy MongoDB singleton, connection pooling, index migrations
│       ├── schemas.py                     # Pydantic v2 request validation models
│       ├── routes/
│       │   ├── activities.py              # Activity CRUD and faceted MongoDB aggregations
│       │   ├── analytics.py               # Nutrition, category spend, and daily-summary aggregations
│       │   ├── auth_webhook.py            # Svix-verified Clerk webhook for session revocation
│       │   ├── chat.py                    # NutriBot contextual coaching with 5-minute context cache
│       │   ├── compare.py                 # Week / month / year period comparisons
│       │   ├── food.py                    # Food log retrieval and deletion
│       │   ├── goals.py                   # Goal CRUD and async/sync 7-day AI meal planning
│       │   ├── llm.py                     # Text and vision meal analysis with server-side ML scoring
│       │   ├── manual_food.py             # Zero-API-cost manual meal logging with ML scoring
│       │   ├── ml.py                      # Preloaded Random Forest prediction helper and /api/predict
│       │   ├── profile.py                 # User profile, nutrition/activity targets, and currency settings
│       │   ├── social.py                  # Community feed posts and likes groundwork
│       │   ├── strava.py                  # Strava OAuth2 flow, token refresh, and bulk activity sync
│       │   ├── streaks.py                 # Current, longest, and total active logging day streaks
│       │   └── water.py                   # Daily water intake logging and goal tracking
│       └── utils/
│           └── chart_style.py             # Server-side Matplotlib chart generation helpers
└── frontend/
    ├── next.config.ts                     # Standalone output config for Docker deployment
    ├── package.json                       # Next.js 16, React 19, Clerk, Recharts, GSAP, Lenis
    ├── eslint.config.mjs                  # ESLint configuration
    ├── tsconfig.json                      # TypeScript configuration
    ├── public/                            # Static SVG assets
    └── src/
        ├── lib/
        │   ├── api.ts                     # Fetch helpers attaching Clerk Bearer tokens (+ 401 retry)
        │   ├── authPolicy.ts              # Auth routes, password reset policy, and error mapping
        │   └── forgotPasswordMachine.ts   # Clerk email-verification password reset state machine
        ├── components/
        │   ├── AuthProvider.tsx           # Clerk user context wrapper
        │   ├── CookieBanner.tsx           # Cookie notice banner
        │   ├── ForgotPasswordFlow.tsx     # Multi-step email verification & password reset UI
        │   ├── GoalForm.tsx               # Target settings and async polling 7-day meal plan UI
        │   ├── HeroSection.tsx            # Animated landing hero section
        │   ├── HomeAnimations.tsx         # Client-side GSAP ScrollTrigger animations
        │   ├── LenisProvider.tsx          # Smooth scrolling provider
        │   ├── LogForm.tsx                # AI text, compressed photo upload, and manual food logging
        │   ├── Nav.tsx                    # Responsive navigation overlay with IST clock
        │   ├── NutritionFlipCard.tsx      # 3D flip card component
        │   ├── TimeRangeSelector.tsx      # Range selector (day, week, month, 3m, 6m, year)
        │   └── charts/
        │       ├── ActivityChart.tsx      # Recharts activity visualization
        │       ├── CalorieChart.tsx       # Recharts daily calorie trend chart
        │       ├── CombinedCompareChart.tsx # Recharts calories-in vs calories-out comparison
        │       ├── MacroChart.tsx         # Recharts protein, carbs, and fats chart
        │       └── SpendChart.tsx         # Recharts food expenditure chart
        └── app/
            ├── layout.tsx                 # Root layout with ClerkProvider and AuthProvider
            ├── globals.css                # Global design tokens and utility styles
            ├── page.tsx                   # Server-rendered landing page
            ├── not-found.tsx              # 404 page
            ├── login/[[...sign-in]]/      # Clerk sign-in page
            ├── sign-up/[[...sign-up]]/    # Clerk sign-up page
            ├── auth/callback/route.ts     # Post-auth redirect handler
            ├── dashboard/                 # Overview dashboard (with loading.tsx and SWR cache)
            ├── log/                       # Meal logging page (with loading.tsx)
            ├── history/                   # Monthly calendar food archive
            ├── insights/                  # Multi-range nutrition, activity, and spending charts
            ├── compare/                   # Period-over-period comparison view
            ├── goals/                     # Goals and AI meal plan generator
            ├── activities/                # Fitness hub, Strava sync, /log, and /history
            ├── settings/                  # Profile targets, currency preferences, and Strava OAuth
            ├── privacy/                   # Privacy policy page
            └── terms/                     # Terms of service page
```

## Tech Stack

- **Frontend**: Next.js 16.2.4 (App Router, standalone build), React 19.2.4, TypeScript 5, Clerk (`@clerk/nextjs`), Recharts, GSAP, Lenis
- **Backend**: Python 3.11, Flask, Gunicorn with `gevent` async workers, Pydantic v2, Flask-Compress, Flask-CORS, `cachetools`
- **Authentication**: Clerk (RS256 JWT verification using local PEM public key or JWKS endpoint)
- **Database**: MongoDB Atlas via `pymongo` (with server-side aggregation pipelines and configurable connection pooling)
- **AI and ML**:
  - Primary and fallback LLMs: Google Gemini (`gemini-2.0-flash-lite`), OpenAI (`gpt-4o-mini`), xAI Grok (`grok-2-1212`), and deterministic offline heuristics
  - Machine learning: Scikit-learn `RandomForestRegressor` (`backend/ml/model.pkl`)
- **Integrations**: Strava OAuth2 and API v3
- **Infrastructure**: Multi-stage Docker, Nginx reverse proxy, Render Blueprint (`render.yaml`)

## Backend API Endpoints

All `/api/*` endpoints except `/api/health`, `/api/strava/callback`, and `/api/auth/clerk-webhook` (which verifies Svix HMAC signatures) require a valid Clerk `Authorization: Bearer <token>` header.

| Module | Endpoints | Purpose |
| :--- | :--- | :--- |
| App Health | `GET /api/health`, `GET /healthz` | Flask DB connectivity check and Nginx readiness probe |
| Auth Webhooks | `POST /api/auth/clerk-webhook` | Evict cached JWTs immediately on Clerk `session.revoked`/`ended`/`removed` events |
| AI Meal Analysis | `POST /api/analyze`, `POST /api/analyze-image` | Extract nutrition from text or uploaded meal photos, compute ML score, save to `food_logs` |
| Manual & Food Logs | `POST /api/food/manual`, `GET /api/logs`, `DELETE /api/logs/<log_id>` | Log meals without AI calls, filter logs by date or range, remove entries |
| ML Scoring | `POST /api/predict` | Compute 0-100 health score, label, and advice from calories, cost, and category |
| Analytics & Compare | `GET /api/analytics`, `GET /api/analytics/daily-summary`, `GET /api/compare` | Aggregated nutrition, category spend, calendar indicators, and period comparisons |
| Goals & Meal Plans | `GET /api/goals`, `POST /api/goals`, `POST /api/goals/meal-plan`, `GET /api/goals/meal-plan/status/<job_id>`, `GET /api/goals/meal-plans` | Manage targets and generate cached or background 7-day AI meal plans |
| Activities | `GET /api/activities`, `POST /api/activities`, `DELETE /api/activities/<activity_id>`, `GET /api/activities/summary` | Track manual and synced workouts with faceted daily and total aggregations |
| Strava Integration | `GET /api/strava/connect`, `GET /api/strava/callback`, `POST /api/strava/sync`, `GET /api/strava/status`, `DELETE /api/strava/disconnect` | OAuth2 connection, token refresh, and 30-day deduplicated workout sync |
| NutriBot Chat | `POST /api/chat` | Personalized markdown coaching backed by a 5-minute cached daily user context |
| Water & Streaks | `GET /api/water`, `POST /api/water`, `GET /api/streaks` | Hydration logging and current/longest active-day streak calculation |
| Profile & Social | `GET /api/profile`, `POST /api/profile`, `POST /api/social/posts`, `GET /api/social/feed`, `POST /api/social/posts/<post_id>/like` | User targets, currency preferences (`INR`/`USD`), and community feed interactions |

## MongoDB Collections

The backend stores data in the database specified by `MONGODB_DB_NAME` (default `nutritrack`) across these collections:

- `food_logs` - AI-analyzed and manual meal entries with macros, cost, and ML Smart Scores
- `activities` - Manual workouts and Strava-synced sessions (deduplicated by `source` and `source_id`)
- `user_goals` - Nutritional, budget, and target-week goals
- `meal_plans` - Generated 7-day AI meal plans linked to `goal_id`
- `user_profiles` - Daily calorie, macro, step, active-minute, water, budget, and currency settings
- `connected_apps` - Encrypted/stored Strava OAuth access and refresh tokens per user
- `water_logs` - Timestamped daily hydration entries
- `posts` - Community shared meal/activity posts and likes

Indexes are defined in `backend/app/mongo_client.py` inside `_ensure_indexes()`. Set `RUN_MIGRATIONS=true` on initial setup or schema updates to create indexes, then keep `RUN_MIGRATIONS=false` in production for faster cold starts.

## Prerequisites

- Node.js 20+
- Python 3.11+
- MongoDB instance or MongoDB Atlas cluster
- Clerk application (Publishable Key and Secret Key; Email + Password + `reset_password_email_code` enabled; optional PEM key, JWKS URL, and webhook secret)
- At least one AI API key (`GEMINI_API_KEY`, `OPENAI_API_KEY`, or `GROK_API_KEY`) - optional; without one, the backend falls back to offline heuristics
- Strava Developer application credentials - optional, required only for Strava workout sync

## Environment Variables

Copy `.env.example` to `.env` in the repository root and configure your values:

```bash
cp .env.example .env
```

| Variable | Required | Description |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Yes | Clerk Publishable Key (inlined into Next.js at build time) |
| `CLERK_SECRET_KEY` | Yes | Clerk Secret Key |
| `CLERK_JWT_KEY` | Recommended | Clerk PEM Public Key for local offline RS256 JWT verification |
| `CLERK_JWKS_URL` | Optional | Clerk JWKS endpoint (or `CLERK_FRONTEND_API`) for dynamic key lookup |
| `CLERK_WEBHOOK_SIGNING_SECRET` | Optional | Clerk Dashboard Webhooks signing secret (`whsec_...`) for immediate session revocation |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL` | No | In-app sign-in route (default: `/login`) |
| `NEXT_PUBLIC_CLERK_SIGN_UP_URL` | No | In-app sign-up route (default: `/sign-up`) |
| `NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL` | No | Default post-sign-in / post-reset redirect (default: `/dashboard`) |
| `NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL` | No | Default post-sign-up redirect (default: `/dashboard`) |
| `MONGODB_URI` | Yes | MongoDB connection string (`mongodb://localhost:27017` or Atlas SRV URI) |
| `MONGODB_DB_NAME` | No | Database name (default: `nutritrack`) |
| `MONGO_MAX_POOL_SIZE` | No | Max MongoDB connections per worker (default: `10`) |
| `RUN_MIGRATIONS` | No | Set `true` once to build MongoDB indexes on startup (default: `false`) |
| `GEMINI_API_KEY` | Optional | Primary LLM key for text and vision meal analysis (`gemini-2.0-flash-lite`) |
| `OPENAI_API_KEY` | Optional | Secondary LLM fallback (`gpt-4o-mini`; also accepts `GPT_API_KEY`) |
| `GROK_API_KEY` | Optional | Tertiary text LLM fallback (`grok-2-1212`; also accepts `XAI_API_KEY`) |
| `NEXT_PUBLIC_API_URL` | Local Dev | `http://localhost:5000` locally; leave empty in Docker/Render for same-origin `/api` routing |
| `CORS_ORIGINS` | No | Comma-separated allowed origins for Flask CORS |
| `FLASK_ENV` | No | `development` locally, `production` in deployment |
| `FLASK_SECRET_KEY` | Production | Secret key for Flask session signing |
| `PORT` | No | Backend port locally (`5000`); public Nginx port in Docker/Render (`8080`) |
| `STRAVA_CLIENT_ID` | Optional | Strava OAuth client ID |
| `STRAVA_CLIENT_SECRET` | Optional | Strava OAuth client secret |
| `STRAVA_REDIRECT_URI` | Optional | OAuth callback URL (e.g., `http://localhost:5000/api/strava/callback`) |
| `FRONTEND_URL` | Optional | Redirect destination after Strava OAuth (`http://localhost:3000` locally) |
| `DEFAULT_DAILY_CALORIE_GOAL` | No | Default daily calorie threshold for summary views (default: `2000`) |
| `DEFAULT_DAILY_BUDGET_USD` | No | Default daily budget constant (default: `30`) |

## Local Development

### 1. Backend Setup

```bash
cd backend
pip install -r requirements.txt
python run.py
```

The Flask API starts on `http://localhost:5000`.

To retrain the Random Forest Smart Score model (`backend/ml/model.pkl`):

```bash
cd backend
python ml/train_model.py
```

### 2. Frontend Setup

In a separate terminal:

```bash
cd frontend
npm install
npm run dev
```

The Next.js frontend starts on `http://localhost:3000`.

### 3. Auth & Password-Reset Verification

Run automated unit/component tests, Clerk environment verification, and backend revocation tests:

```bash
cd frontend
npm test
npm run test:clerk-config

cd ../backend
python -m pytest -v tests/test_auth_revocation.py
```

## Docker Deployment (Local)

The `Dockerfile` builds the Next.js standalone bundle, compiles Python wheels, and runs Nginx + Next.js + Gunicorn via `start.sh`. Because `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` is inlined into the frontend bundle during `npm run build`, pass it as a build argument:

```bash
docker build \
  --build-arg NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_your_key_here \
  --build-arg NEXT_PUBLIC_API_URL= \
  -t nutritrack-ai .

docker run -p 8080:8080 --env-file .env nutritrack-ai
```

The application is served through Nginx at `http://localhost:8080`.

## Render Deployment (Production)

This repository includes `render.yaml` for deploying as a single Docker web service on Render with `/healthz` health checks.

1. Push the repository to GitHub.
2. Create a new Web Service on Render (or apply the `render.yaml` Blueprint) and connect the repository.
3. Configure environment variables in the Render Dashboard:
   - `MONGODB_URI` and `MONGODB_DB_NAME`
   - `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, and optionally `CLERK_JWT_KEY` / `CLERK_JWKS_URL`
   - At least one AI key (`GEMINI_API_KEY`, `OPENAI_API_KEY`, or `GROK_API_KEY`)
   - Optional Strava variables (`STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `STRAVA_REDIRECT_URI`, `FRONTEND_URL`) and `CORS_ORIGINS` matching your Render URL
4. Leave `NEXT_PUBLIC_API_URL` unset or empty so frontend API calls route through Nginx on the same origin.
5. Deploy. On first deployment, set `RUN_MIGRATIONS=true` once if indexes do not yet exist in MongoDB, then revert it to `false`.
