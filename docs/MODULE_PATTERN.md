# How a feature is laid out

One folder for each feature, in `src/individual/<feature>` (or `src/features/<feature>` before signing in). Each folder in
it has one job, so a change lands in one place. A small feature has only the folders it needs. `src/individual/markets` is
a full example.

| Folder | Holds | Does not hold |
|---|---|---|
| `pages/` | One file for each route. Puts components together | Calls, sums, fixed values |
| `components/` | How something looks. Its own small state only | Calls |
| `hooks/` | Loading, caching and refreshing, with React Query | How it looks |
| `api/` | Calls to our API, and turning answers into this feature's types | State |
| `lib/` | Sums and rules, without React, each with a test beside it | Calls |
| `types/`, `config/` | Shapes, and fixed lists and wording | Logic |

## Where code goes when two features need it

- In `src/shared`: `ui` for the design system, `lib` for the rest, `platform` for what differs on a phone.
- `src/shared` does not import from a feature. The exceptions today: who is signed in (`features/auth`) and the version
  of the terms (`features/legal`).
- A feature may use another's `hooks` and `api`. If you need its component, move that to `shared/ui`. Only Home shows
  another feature's components.

## Data

- `api` in `src/shared/lib/api.ts` is the only way to our server. It answers `{ data, error }`.
- One query key for each thing, in the hook that loads it. After a change, refresh that key.
- Loading, failed and empty are three different screens. Never show a failed load as empty.
- Refresh on a timer only where it matters, and slow down or stop while the page is hidden.

## Imports

`@/` across folders, `./` inside one.
