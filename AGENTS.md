# MyDevice Engineering & GitHub Flow Rules

This repository follows strict open-source engineering, security, and GitHub Flow standards. Both human contributors and AI coding agents MUST follow these rules.

## 1. Branching Strategy (GitHub Flow)
- **NEVER push directly to `main`** after the initial repository setup.
- Always create a dedicated branch from the latest `main` before making changes:
  - `feat/<short-description>` — new features or enhancements
  - `fix/<short-description>` — bug fixes and security/accuracy fixes
  - `docs/<short-description>` — documentation-only updates
  - `refactor/<short-description>` — code restructuring without behavior changes
  - `chore/<short-description>` — tooling, dependencies, CI/CD, maintenance
- Merge changes into `main` only via Pull Request after verification.

## 2. Commit Message Convention (Conventional Commits)
Use clear, atomic Conventional Commits:
- `feat(scope): add ...`
- `fix(scope): resolve ...`
- `docs(scope): update ...`
- `refactor(scope): simplify ...`
- `perf(scope): optimize ...`
- `chore(scope): configure ...`

## 3. Security & Privacy First
- **Never commit** `.env`, credentials, API keys (e.g., VirusTotal keys), tokens, private keys, or personal logs.
- All system-modifying features (cleaner, process killer, startup deletion, power plans) MUST:
  - Prefer safe/reversible operations (e.g., Recycle Bin via `trash`) where possible.
  - Validate inputs strictly (no command injection in PowerShell/CMD calls).
  - Use `CREATE_NO_WINDOW` (`0x08000000`) for background Windows subprocesses.
  - Handle non-Administrator permissions gracefully without crashing.

## 4. Mandatory Self-Review & Verification Before Commit
Before staging and committing any change:
1. Run `git status` and `git diff` to audit every modified and untracked file.
2. Verify frontend typecheck & build: `npm run build` (`tsc && vite build`).
3. Verify Rust backend compiles cleanly: `cargo check` (inside `src-tauri/`).
4. Test runtime behavior on Windows when modifying UI, Tauri windowing, or native system APIs.
5. Keep diffs focused and cleanly scoped to the current branch's purpose.
