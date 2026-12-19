/**
 * Directory entry point.
 *
 * Node's test runner resolves a positional directory as a module path in some
 * releases, so `node --test tests/` needs this file. Importing every test
 * module registers its cases with `node:test` in one process; `node --test`
 * without arguments still discovers the individual `*.test.mjs` files.
 */
import "./bundle-package.test.mjs";
import "./client-bundle.test.mjs";
import "./config.test.mjs";
import "./authorize.test.mjs";
import "./endpoint.test.mjs";
import "./headers.test.mjs";
import "./integration.test.mjs";
import "./integration-pin.test.mjs";
import "./monitor.test.mjs";
import "./pin.test.mjs";
import "./pin-client.test.mjs";
import "./plugin-smoke.test.mjs";
import "./schema.test.mjs";
import "./store.test.mjs";