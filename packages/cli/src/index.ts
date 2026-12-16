#!/usr/bin/env node
import { runCLI } from './cli';

runCLI().catch((err) => {
  console.error('❌', err.message);
  process.exit(1);
});
