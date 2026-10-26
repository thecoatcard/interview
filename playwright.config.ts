import { defineConfig } from "@playwright/test";
import { config } from "dotenv";
config({ quiet: true });
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 45000,
  workers: 1,
  reporter: "list",
});
