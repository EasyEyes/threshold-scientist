const ORIGINAL_FIREBASE_CONFIG = process.env.FIREBASE_COMPILER_CONFIG;
const ORIGINAL_PROXY_TARGET = process.env.NETLIFY_PROXY_TARGET;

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

test("development requires the compiler Firebase config", () => {
  process.env.FIREBASE_COMPILER_CONFIG = "";
  expect(developmentConfig).toThrow("FIREBASE_COMPILER_CONFIG is required");
});

test("development proxy honors NETLIFY_PROXY_TARGET", () => {
  process.env.NETLIFY_PROXY_TARGET = "http://localhost:8888";
  const config = developmentConfig();
  expect(config.devServer.proxy[1].target).toBe("http://localhost:8888");
});
