import dotenv from "dotenv";

// `.env` is committed to the repo, so machine-specific secrets (like the local
// database password) belong in the git-ignored `.env.local`. When a key is set
// in both files, the value from `.env.local` wins.
dotenv.config({ path: [".env.local", ".env"], quiet: true });
