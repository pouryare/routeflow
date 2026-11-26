import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    /* A nested git worktree -- a second, full checkout of this app. `eslint` with no
       arguments walked it as if it were source, which is where roughly 12,200 of the
       12,264 problems `npm run lint` used to report came from, and why the command was
       not worth running. A separate checkout lints on its own terms. */
    ".claude/**",
    /* Assistant-workflow tooling (brainstorming server, graph renderer): standalone CommonJS
       scripts that are not part of the app and are never bundled, so the app's ESM/TypeScript
       rules do not describe them. Ignored by directory, like `.claude/**`, not file by file. */
    ".zoocode/**",
    ".zoocodeules/**",
  ]),
  {
    /* Every database call returns a Promise since the move toward PostgreSQL (Wave P). A
     * forgotten `await` would not fail loudly: the write still lands, but later, outside its
     * transaction, and its error goes nowhere. These rules need type information, so they run
     * with the project's tsconfig, on the code that reaches the database: lib, the API routes,
     * server actions, scripts and tests. Client screens (app/(shell) pages, components) are
     * left out: they start fetches on purpose without waiting (a refresh on focus, a save from
     * a tap), and none of them holds a database handle. */
    files: ["lib/**/*.ts", "app/api/**/*.ts", "app/**/actions.ts", "scripts/**/*.ts", "tests/**/*.ts", "tests/**/*.tsx", "proxy.ts"],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: { attributes: false } }],
      "@typescript-eslint/await-thenable": "error",
    },
  },
  {
    /* A mock that answers with a Promise where the type says void is how a test fakes fetch. */
    files: ["tests/**/*.ts", "tests/**/*.tsx"],
    rules: { "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: false }] },
  },
  {
    /* `@next/next/no-img-element` wants every image routed through the optimiser. Avatar
     * draws 34px thumbnails of files that already live in /public, where the optimiser
     * would cost a request to resize something already the right size. Set here rather
     * than with an in-source `eslint-disable`, which tests/no-lint-suppressions.test.ts
     * bans outright -- lint stays clean because the code is right, not because the linter
     * was told to look away.
     * The storage trash shows private, owner-only previews that must not enter the optimiser's
     * shared cache. */
    files: ["components/meridian/Avatar.tsx", "app/(shell)/sales/admin/users/page.tsx", "components/storage/StorageTrash.tsx"],
    rules: { "@next/next/no-img-element": "off" },
  },
  {
    /* Lesson images and the original-ratio crop preview take their height from the
     * image itself. Their sources are authenticated URLs and browser-local blob URLs,
     * respectively, so they load directly in the browser. */
    files: ["components/academy/LessonBody.tsx", "components/mobile/PhotoCropSheet.tsx"],
    rules: { "@next/next/no-img-element": "off" },
  },
]);

export default eslintConfig;
