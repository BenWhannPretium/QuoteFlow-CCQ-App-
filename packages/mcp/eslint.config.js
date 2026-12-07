import { ccqConfig } from '@ccq/config/eslint';

export default [
  ...ccqConfig({ tsconfigRootDir: import.meta.dirname }),
  {
    // The MCP SDK's "./*" export maps types to "./dist/esm/*.d.ts", which the import resolver cannot
    // follow for `…/server/mcp.js`; TypeScript and Node resolve it (typecheck and the tests prove it).
    rules: {
      'import-x/no-unresolved': ['error', { ignore: ['^@modelcontextprotocol/sdk/'] }],
    },
  },
];
