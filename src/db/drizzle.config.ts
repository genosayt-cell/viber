import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'sqlite',
  dbCredentials: {
    url: process.env['LOCAL_DB_PATH'] || './data/viber.db',
  },
  verbose: true,
});
