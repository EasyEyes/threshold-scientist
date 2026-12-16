/* eslint-disable @typescript-eslint/no-var-requires */
/* eslint-disable no-undef */
require("dotenv").config();
const webpack = require("webpack");
const { CleanWebpackPlugin } = require("clean-webpack-plugin");
const fs = require("fs");
const path = require("path");
const { URL } = require("node:url");

// The API and compiler are pinned to the index produced by the same build.
const readPhraseAnalysisFingerprint = () => {
  const filename = path.resolve(
    __dirname,
    "../../netlify/functions/study-phrase-analysis/source-index.json",
  );
  if (!fs.existsSync(filename)) return "";
  return JSON.parse(fs.readFileSync(filename, "utf8")).fingerprint;
};

const readPhraseAnalysisParameters = () => {
  const filename = path.resolve(
    __dirname,
    "../../netlify/functions/study-phrase-analysis/source-index.json",
  );
  if (!fs.existsSync(filename)) return [];
  const parameters = new Set();
  const visit = (expression) => {
    if (!expression) return;
    if (expression.kind === "parameter") parameters.add(expression.name);
    visit(expression.left);
    visit(expression.right);
    visit(expression.argument);
  };
  const index = JSON.parse(fs.readFileSync(filename, "utf8"));
  for (const site of [...index.sites, ...(index.glossarySites ?? [])])
    for (const guard of site.guards) visit(guard.expression);
  return [...parameters].sort();
};

const DEPLOYMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

// Public Firebase web-app identifiers used by the deployed compiler. Local
// development can keep using the legacy API key/database URL variables.
const DEVELOPMENT_FIREBASE_DEFAULTS = {
  authDomain: "easyeyes-compiler.firebaseapp.com",
  databaseURL: "https://easyeyes-compiler-default-rtdb.firebaseio.com",
  projectId: "easyeyes-compiler",
  appId: "1:930762152800:web:5c8228f0e264df736d9c05",
};

const compilerFirebaseDefinitions = (development = false) => {
  const rawConfig = process.env.FIREBASE_COMPILER_CONFIG;
  let firebaseConfig;
  if (development && !rawConfig) {
    firebaseConfig = {
      apiKey: process.env.FIREBASE_API_KEY || "",
      ...DEVELOPMENT_FIREBASE_DEFAULTS,
      databaseURL:
        process.env.FIREBASE_DATABASE_URL ||
        DEVELOPMENT_FIREBASE_DEFAULTS.databaseURL,
    };
  } else {
    try {
      firebaseConfig = JSON.parse(rawConfig);
    } catch {
      throw new Error(
        "FIREBASE_COMPILER_CONFIG is required and must be valid JSON",
      );
    }
  }

  const requiredFields = [
    "apiKey",
    "authDomain",
    "databaseURL",
    "projectId",
    "appId",
  ];
  if (
    !firebaseConfig ||
    requiredFields.some(
      (field) =>
        typeof firebaseConfig[field] !== "string" ||
        !firebaseConfig[field] ||
        /\s/.test(firebaseConfig[field]),
    ) ||
    !URL.canParse(firebaseConfig.databaseURL) ||
    new URL(firebaseConfig.databaseURL).protocol !== "https:"
  ) {
    throw new Error(
      "FIREBASE_COMPILER_CONFIG must contain valid Firebase web app settings and an HTTPS databaseURL",
    );
  }

  return {
    "process.env.FIREBASE_COMPILER_CONFIG": JSON.stringify(
      JSON.stringify(firebaseConfig),
    ),
    // The bundled Threshold sound module still uses this name.
    "process.env.FIREBASE_API_KEY": JSON.stringify(
      process.env.FIREBASE_API_KEY_SOUND || "",
    ),
  };
};

const validateDeploymentId = (value) => {
  if (typeof value !== "string" || !DEPLOYMENT_ID_PATTERN.test(value)) {
    throw new Error(
      "DEPLOY_ID must be 1-128 characters containing only letters, numbers, underscores, or hyphens",
    );
  }

  return value;
};

class CompilerDeploymentAssetsPlugin {
  constructor(deploymentId) {
    this.deploymentId = deploymentId;
  }

  apply(compiler) {
    compiler.hooks.thisCompilation.tap(
      "CompilerDeploymentAssetsPlugin",
      (compilation) => {
        compilation.hooks.processAssets.tap(
          {
            name: "CompilerDeploymentAssetsPlugin",
            stage: webpack.Compilation.PROCESS_ASSETS_STAGE_SUMMARIZE,
          },
          () => {
            const bundle = compilation.entrypoints
              .get("main")
              .getFiles()
              .find((file) => file.endsWith(".js"));
            const template = fs.readFileSync(
              path.resolve(__dirname, "index.html"),
              "utf8",
            );
            const html = template
              .replace(
                "</head>",
                `    <meta name="easyeyes-deployment-id" content="${this.deploymentId}">\n  </head>`,
              )
              .replace(
                '<script src="/compiler/dist/main.js"></script>',
                `<script src="/compiler/dist/${bundle}"></script>`,
              );

            compilation.emitAsset(
              "index.html",
              new webpack.sources.RawSource(html),
            );
            compilation.emitAsset(
              "deployment.json",
              new webpack.sources.RawSource(
                JSON.stringify({ deploymentId: this.deploymentId }),
              ),
            );
          },
        );
      },
    );
  }
}

// Match threshold's Vite dev proxy: audit/analysis APIs come from the
// deployed backend, so the compiler needs no local admin credentials.
const netlifyFunctionsProxy = [
  {
    // The analysis must use this checkout's source-index fingerprint.
    context: ["/.netlify/functions/study-phrase-analysis"],
    target: process.env.STUDY_ANALYSIS_PROXY_TARGET || "http://localhost:8888",
    changeOrigin: true,
    secure: true,
  },
  {
    context: ["/.netlify/functions"],
    target: process.env.NETLIFY_PROXY_TARGET || "https://easyeyes.app",
    changeOrigin: true,
    secure: true,
  },
];

const config = {
  entry: path.resolve(__dirname, "source/index.js"),
  module: {
    rules: [
      {
        test: /\.wasm$/,
        type: "asset/resource",
      },
      {
        // Example experiment tables, bundled as text for the studio's
        // templates (source/studio/examples.ts).
        test: /\.csv$/i,
        type: "asset/source",
      },
      {
        test: /\.css$/i,
        exclude: /node_modules/,
        use: ["style-loader", "css-loader"],
      },
      {
        test: /\.scss$/i,
        exclude: /node_modules/,
        use: [
          "style-loader",
          {
            loader: "css-loader",
            options: {
              importLoaders: true,
            },
          },
          // "postcss-loader",
          {
            loader: "sass-loader",
            options: {
              sassOptions: {
                silenceDeprecations: ["legacy-js-api", "import"],
              },
            },
          },
        ],
      },
      {
        test: /\.tsx?$/i,
        use: {
          loader: "ts-loader",
          options: {
            configFile: path.resolve(__dirname, "tsconfig.json"),
          },
        },
        exclude: /node_modules/,
      },
      {
        test: /\.(js|jsx)$/i,
        loader: "babel-loader",
        exclude: [/node_modules/],
        options: { presets: ["@babel/env"] },
      },
      {
        test: /\.svg$/,
        use: "@svgr/webpack",
      },
    ],
  },
  resolve: {
    extensions: [".tsx", ".ts", ".js"],
    // harfbuzzjs and wawoff2 (used by the preprocessor's font shaping check)
    // ship emscripten glue that references node builtins behind runtime
    // environment guards; stub them out for the browser bundle.
    fallback: {
      fs: false,
      path: false,
      url: false,
      module: false,
    },
  },
  output: {
    filename: "main.js",
    path: path.resolve(__dirname, "dist/"),
    publicPath: "/compiler/dist/",
  },
};

// const plugins = [new CleanWebpackPlugin()];
const plugins = [];

const redirect_uri = (uri) =>
  `https://gitlab.pavlovia.org/oauth/authorize`.concat(
    `?client_id=63785db109412d3b2a6179ada78be8a3411936184b467f678c8251fda96d8c14`,
    `&scope=api&response_type=code`,
    `&redirect_uri=${uri}`,
  );

module.exports = (env) => {
  if (env.development) {
    const developmentConfig = Object.assign({}, config, {
      entry: env.e2e
        ? path.resolve(__dirname, "tests/e2e/fixtures/compilerHarness.jsx")
        : config.entry,
      mode: "development",
      optimization: {
        minimize: false,
      },
      plugins: [
        ...plugins,
        new webpack.ProgressPlugin(),
        new webpack.DefinePlugin({
          "process.env.PHRASE_ANALYSIS_PARAMETERS": JSON.stringify(
            JSON.stringify(readPhraseAnalysisParameters()),
          ),
          "process.env.PHRASE_ANALYSIS_FINGERPRINT": JSON.stringify(
            readPhraseAnalysisFingerprint(),
          ),
          "process.env.debug": true,
          "process.env.REDIRECT_URL": JSON.stringify(
            redirect_uri("http%3A%2F%2Flocalhost%3A5500%2Fredirect"),
          ),
          "process.env.GITHUB_PAT": JSON.stringify(""),
          ...compilerFirebaseDefinitions(true),
          "process.env.FIREBASE_API_KEY_SOUND": JSON.stringify(
            process.env.FIREBASE_API_KEY_SOUND || "",
          ),
          "process.env.SENTRY_DSN": JSON.stringify(
            process.env.SENTRY_DSN || "",
          ),
          "process.env.SENTRY_ENVIRONMENT": JSON.stringify(
            process.env.SENTRY_ENVIRONMENT || "development",
          ),
        }),
      ],
      // watch: true,
      devtool: "source-map",
      devServer: {
        port: 5500,
        static: {
          directory: path.join(__dirname, "../"),
          publicPath: "/",
          watch: false,
        },
        open: true,
        hot: true,
        liveReload: true,
        historyApiFallback: {
          rewrites: [
            // The Studio's URL (/compiler/studio) serves the compiler page,
            // as netlify.toml does in production.
            {
              from: /^\/compiler\/studio\/?$/,
              to: "/experiment/index.html",
            },
            {
              from: /^\/compiler(\/|$)/,
              to: (context) =>
                context.parsedUrl.pathname.replace(
                  /^\/compiler(\/|$)/,
                  "/experiment$1",
                ),
            },
          ],
        },
        // devMiddleware: {
        //   writeToDisk: true,
        // },
        watchFiles: {
          paths: [
            path.join(__dirname, "source/**/*"),
            path.join(__dirname, "experiment/**/*"),
          ],
          options: {
            ignored: /dist/,
          },
        },
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "*",
          "Access-Control-Allow-Methods": "*",
        },
        proxy: netlifyFunctionsProxy,
      },
      output: {
        filename: "main.js",
        path: path.resolve(__dirname, "dist/"),
        publicPath: "/compiler/dist/",
      },
    });
    if (env.e2e) {
      developmentConfig.resolve = {
        ...config.resolve,
        alias: {
          "../threshold/preprocess/gitlabUtils": path.resolve(
            __dirname,
            "tests/e2e/fixtures/gitlabBoundary.js",
          ),
          "./components/prolificPersistence": path.resolve(
            __dirname,
            "tests/e2e/fixtures/gitlabBoundary.js",
          ),
          "./components/firebase": path.resolve(
            __dirname,
            "tests/e2e/fixtures/firebaseBoundary.js",
          ),
        },
      };
      developmentConfig.devServer.open = false;
      developmentConfig.devServer.port = 5510;
    }
    return developmentConfig;
  } else if (env.production) {
    const deploymentIdInput = process.env.DEPLOY_ID;
    if (!deploymentIdInput) {
      throw new Error("DEPLOY_ID is required for production compiler builds");
    }
    const deploymentId = validateDeploymentId(deploymentIdInput);

    return Object.assign({}, config, {
      mode: "production",
      optimization: {
        minimize: true,
      },
      plugins: [
        ...plugins,
        new CompilerDeploymentAssetsPlugin(deploymentId),
        new webpack.DefinePlugin({
          "process.env.PHRASE_ANALYSIS_PARAMETERS": JSON.stringify(
            JSON.stringify(readPhraseAnalysisParameters()),
          ),
          "process.env.PHRASE_ANALYSIS_FINGERPRINT": JSON.stringify(
            readPhraseAnalysisFingerprint(),
          ),
          "process.env.debug": false,
          "process.env.REDIRECT_URL": JSON.stringify(
            redirect_uri("https%3A%2F%2Feasyeyes.app%2Fredirect"),
          ),
          "process.env.GITHUB_PAT": JSON.stringify(""),
          ...compilerFirebaseDefinitions(),
          "process.env.FIREBASE_API_KEY_SOUND": JSON.stringify(
            process.env.FIREBASE_API_KEY_SOUND || "",
          ),
          "process.env.SENTRY_DSN": JSON.stringify(
            process.env.SENTRY_DSN || "",
          ),
          "process.env.SENTRY_ENVIRONMENT": JSON.stringify(
            process.env.SENTRY_ENVIRONMENT || "production",
          ),
          "process.env.DEPLOY_ID": JSON.stringify(deploymentId),
        }),
      ],
      output: {
        filename: "main.[contenthash].js",
        path: path.resolve(__dirname, "dist/"),
        publicPath: "/compiler/dist/",
      },
    });
  }
};
