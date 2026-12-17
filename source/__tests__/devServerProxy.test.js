const ORIGINAL_FIREBASE_CONFIG = process.env.FIREBASE_COMPILER_CONFIG;
const ORIGINAL_PROXY_TARGET = process.env.NETLIFY_PROXY_TARGET;
const ORIGINAL_FIREBASE_API_KEY = process.env.FIREBASE_API_KEY;
const ORIGINAL_FIREBASE_DATABASE_URL = process.env.FIREBASE_DATABASE_URL;

beforeEach(() => {
  jest.resetModules();
  process.env.FIREBASE_COMPILER_CONFIG = JSON.stringify({
    apiKey: "test-key",
    authDomain: "test-local.firebaseapp.com",
    projectId: "test-local",
    databaseURL: "https://test-local-default-rtdb.firebaseio.com",
    appId: "test-app",
  });
  delete process.env.NETLIFY_PROXY_TARGET;
});

afterEach(() => {
  if (ORIGINAL_FIREBASE_CONFIG === undefined)
    delete process.env.FIREBASE_COMPILER_CONFIG;
  else process.env.FIREBASE_COMPILER_CONFIG = ORIGINAL_FIREBASE_CONFIG;
  if (ORIGINAL_PROXY_TARGET === undefined)
    delete process.env.NETLIFY_PROXY_TARGET;
  else process.env.NETLIFY_PROXY_TARGET = ORIGINAL_PROXY_TARGET;
  if (ORIGINAL_FIREBASE_API_KEY === undefined)
    delete process.env.FIREBASE_API_KEY;
  else process.env.FIREBASE_API_KEY = ORIGINAL_FIREBASE_API_KEY;
  if (ORIGINAL_FIREBASE_DATABASE_URL === undefined)
    delete process.env.FIREBASE_DATABASE_URL;
  else process.env.FIREBASE_DATABASE_URL = ORIGINAL_FIREBASE_DATABASE_URL;
});

const developmentConfig = () =>
  require("../../webpack.config")({ development: true });

test("development server proxies Netlify functions to the deployed backend", () => {
  const config = developmentConfig();
  expect(config.devServer.proxy).toEqual([
    expect.objectContaining({
      context: ["/.netlify/functions/study-phrase-analysis"],
      target: "http://localhost:8888",
      changeOrigin: true,
      secure: true,
    }),
    expect.objectContaining({
      context: ["/.netlify/functions"],
      target: "https://easyeyes.app",
      changeOrigin: true,
      secure: true,
    }),
  ]);
});

test("development builds public Firebase defaults from legacy settings", () => {
  process.env.FIREBASE_COMPILER_CONFIG = "";
  process.env.FIREBASE_API_KEY = "legacy-compiler-key";
  process.env.FIREBASE_DATABASE_URL = "https://legacy.firebaseio.com";

  const config = developmentConfig();
  const plugin = config.plugins.find(
    (candidate) =>
      candidate.definitions?.["process.env.FIREBASE_COMPILER_CONFIG"],
  );
  const embedded = JSON.parse(
    JSON.parse(plugin.definitions["process.env.FIREBASE_COMPILER_CONFIG"]),
  );
  expect(embedded).toEqual({
    apiKey: "legacy-compiler-key",
    authDomain: "easyeyes-compiler.firebaseapp.com",
    databaseURL: "https://legacy.firebaseio.com",
    projectId: "easyeyes-compiler",
    appId: "1:930762152800:web:5c8228f0e264df736d9c05",
  });
});

test("development rejects malformed explicit Firebase JSON", () => {
  process.env.FIREBASE_COMPILER_CONFIG = "not JSON";
  expect(developmentConfig).toThrow("FIREBASE_COMPILER_CONFIG is required");
});

test("development proxy honors NETLIFY_PROXY_TARGET", () => {
  process.env.NETLIFY_PROXY_TARGET = "http://localhost:8888";
  const config = developmentConfig();
  expect(config.devServer.proxy[1].target).toBe("http://localhost:8888");
});
