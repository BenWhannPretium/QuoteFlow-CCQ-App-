// The local MCP server's launcher (`pnpm mcp:local`, and the command an MCP client runs): `node
// <this file>`. It loads tsx from this package, wherever it is started from (an MCP client may start it in
// any folder), then runs `src/stdio.ts`. stdout carries MCP messages only.
import { register } from 'tsx/esm/api';

register();
const { main } = await import('./src/stdio.ts');
await main();
