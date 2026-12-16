import { createServer } from 'node:http';

const { PORT = '3000', DATABASE_URL } = process.env;
const stripeKey = process.env['STRIPE_SECRET_KEY'];

// A commented-out reference is ignored: process.env.LEGACY_TOKEN

/** The name is only known at runtime, so envsafe-check reports it as a note. */
export function feature(name: string): boolean {
  return process.env[`FEATURE_${name}`] === 'on';
}

createServer((_request, response) => {
  response.end(`database: ${Boolean(DATABASE_URL)}, payments: ${Boolean(stripeKey)}`);
}).listen(Number(PORT));
