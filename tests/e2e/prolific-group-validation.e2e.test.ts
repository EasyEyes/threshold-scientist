import { expect, test, Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { loadGlossaryForTests } from "../../threshold/tests/helpers/glossary";
import { loadPhrasesForTests } from "../../threshold/tests/helpers/phrases";

// Reuse Threshold's snapshot loaders; first run populates its ignored catalog cache.
let glossary: unknown;
let phrases: unknown;
test.beforeAll(async () => {
  [glossary, phrases] = await Promise.all([
    loadGlossaryForTests(),
    loadPhrasesForTests(),
  ]);
});
const unsortedSource =
  readFileSync(
    resolve(__dirname, "../../threshold/examples/tables/minimalExperiment.csv"),
    "utf8",
  ).replace(/\r\n/g, "\n") +
  `\n_prolific1ProjectID,workspace-e2e\n_prolific2CompletionPathAddToGroup,testGroup\n_prolific2AbortedAddToGroup,testGroup\n_online1RecruitmentService,Prolific\n_online1Title,Group study\n_online2Participants,20\n_online2Minutes,15\n_online2Pay,2\n_online2PayPerHour,8\n`;
const sortSource = (csv: string) =>
  csv
    .replace(/^\uFEFF/, "")
    .split("\n")
    .filter(Boolean)
    .sort((a, b) => {
      const left = a.split(",")[0].toLowerCase();
      const right = b.split(",")[0].toLowerCase();
      return left < right ? -1 : left > right ? 1 : 0;
    })
    .join("\n");
const source = sortSource(unsortedSource);
let unexpectedBrowserErrors: string[] = [];
test.afterEach(() => expect(unexpectedBrowserErrors).toEqual([]));
async function setup(page: Page) {
  const browserErrors = (unexpectedBrowserErrors = []);
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("console", (message) => {
    if (
      message.type() !== "error" ||
      message.text().startsWith("[Compiler:validation]")
    )
      return;
    if (
      message.location().url.includes("/prolific/participant-groups/") &&
      message.text().includes("400")
    )
      return;
    browserErrors.push(message.text());
  });
  test.info().annotations.push({
    type: "fixture",
    description:
      "Real Table/preprocessing/App handoff/Running; external catalogs, GitLab, upload and activation are fixtures.",
  });
  await page.route("https://docs.google.com/spreadsheets/**", (route) =>
    route.fulfill({ body: "INPUT PARAMETER,TYPE\n_prolific1ProjectID,text" }),
  );
  await page.route("**/.netlify/functions/study-phrase-analysis", (route) => {
    const body = route.request().postDataJSON();
    return route.fulfill({
      json: {
        schemaVersion: 1,
        fingerprint: body.fingerprint,
        fullRuntimeAnswerAvailable: false,
        candidateKeys: [],
        sites: [],
        limitations: [],
      },
    });
  });
  await page.route("**/.netlify/functions/glossary-audit-compiler", (route) =>
    route.fulfill({
      json: {
        id: "fixture",
        generatedAt: "2026-12-06",
        glossaryVersion: (glossary as any).version,
        usedKeys: Object.keys((glossary as any).glossary),
        unusedKeys: [],
      },
    }),
  );
  await page.route("**/e2e/glossary", (route) =>
    route.fulfill({ json: glossary }),
  );
  await page.route("**/e2e/phrases", (route) =>
    route.fulfill({ json: phrases }),
  );
  await page.route("https://gitlab.pavlovia.org/api/v4/**", (route) =>
    route.request().url().includes("PROLIFIC_TOKEN")
      ? route.fulfill({ body: "e2e-prolific-token" })
      : route.fulfill({
          json: [{ id: "resources", name: "EasyEyesResources" }],
        }),
  );
  await page.route("https://fonts.googleapis.com/**", (route) =>
    route.fulfill({ body: "/* font boundary */" }),
  );
  await page.route("**/.netlify/functions/prolific-access", (route) =>
    route.fulfill({ json: { status: "member" } }),
  );
  await page.route("https://app.prolific.com/**", (route) =>
    route.fulfill({ body: "Prolific fixture" }),
  );
  await page.goto("/compiler/?groupValidation");
  await expect(
    page.getByRole("heading", { name: "Prolific group compile integration" }),
  ).toBeVisible();
  return browserErrors;
}
const compile = (page: Page, csv = source, filename = "group-study.csv") =>
  page.getByLabel("Compile spreadsheet").setInputFiles({
    name: filename,
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });

test("G1 actual Table preprocessing and upload handoff reuse both group IDs for the draft", async ({
  page,
}) => {
  let reads = 0;
  let payload: any;
  await setup(page);
  await page.route(
    "**/.netlify/functions/prolific/participant-groups/**",
    (route) => {
      reads++;
      expect(
        new URL(route.request().url()).searchParams.get("project_id"),
      ).toBe("workspace-e2e");
      return route.fulfill({
        json: { results: [{ id: "validated-group", name: "testGroup" }] },
      });
    },
  );
  await page.route("**/.netlify/functions/prolific/studies/*", (route) => {
    payload = route.request().postDataJSON();
    return route.fulfill({
      json: { id: "created-group-study", status: "UNPUBLISHED" },
    });
  });
  await compile(page);
  await page
    .getByRole("button", { name: "Complete fixture upload and activation" })
    .click();
  await page
    .getByRole("button", { name: "Create Prolific study to run online" })
    .click();
  await expect(
    page.getByRole("button", { name: "Open Prolific study" }),
  ).toBeVisible();
  expect(reads).toBe(1);
  await page.screenshot({
    path: test.info().outputPath("group-draft.png"),
    fullPage: true,
  });
  const actions = payload.completion_codes.flatMap(
    (code: any) => code.actions ?? [],
  );
  expect(
    actions
      .filter((action: any) => action.action === "ADD_TO_PARTICIPANT_GROUP")
      .map((action: any) => action.participant_group),
  ).toEqual(["validated-group", "validated-group"]);
  const saved = await page.evaluate(
    () =>
      window.__EASYEYES_E2E__.repositories.compiled.files[
        ".easyeyes/prolific-study-config.json"
      ],
  );
  expect(saved).not.toContain("validated-group");
});

test("U04 nonmember compilation uploads without group reads and shows the request action", async ({
  page,
}) => {
  await setup(page);
  let reads = 0;
  await page.route("**/.netlify/functions/prolific-access", (route) =>
    route.fulfill({
      json: {
        status: "nonmember",
        projectId: "workspace-e2e",
        ownerEmail: "owner@example.invalid",
        requesterEmail: "scientist@example.invalid",
      },
    }),
  );
  await page.route(
    "**/.netlify/functions/prolific/participant-groups/**",
    (route) => {
      reads++;
      return route.abort();
    },
  );
  await compile(page);
  await page
    .getByRole("button", { name: "Complete fixture upload and activation" })
    .click();
  await expect(
    page.getByRole("button", {
      name: "Request project access to create Prolific study",
    }),
  ).toBeVisible();
  await expect(
    page
      .getByTestId("running-actions")
      .getByText(/skipped Prolific validation/),
  ).toBeVisible();
  expect(reads).toBe(0);
});

test("U06 rejected group lookup warns and leaves the compile usable", async ({
  page,
}) => {
  await setup(page);
  await page.route(
    "**/.netlify/functions/prolific/participant-groups/**",
    (route) =>
      route.fulfill({
        status: 400,
        json: { error: "fixture rejected scope", stage: "groups" },
      }),
  );
  await compile(page);
  await page
    .getByRole("button", { name: "Complete fixture upload and activation" })
    .click();
  await expect(
    page
      .getByTestId("running-actions")
      .getByText(/Prolific is temporarily unavailable/),
  ).toBeVisible();
});

test("G8 account replacement during group lookup cannot publish compile success", async ({
  page,
}) => {
  await setup(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let began!: () => void;
  const started = new Promise<void>((resolve) => (began = resolve));
  await page.route(
    "**/.netlify/functions/prolific/participant-groups/**",
    async (route) => {
      began();
      await gate;
      await route.fulfill({
        json: { results: [{ id: "stale-group", name: "testGroup" }] },
      });
    },
  );
  await compile(page);
  await Promise.race([
    started,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("Group lookup did not begin")), 5000),
    ),
  ]);
  await page.getByRole("button", { name: "Change account" }).click();
  release();
  await expect(page.getByTestId("settled-compiles")).toHaveText("1");
  await expect(
    page.getByRole("button", {
      name: "Complete fixture upload and activation",
    }),
  ).toHaveCount(0);
});

test("G3 request submission and recheck require confirmed membership and an explicit compile retry", async ({
  page,
}) => {
  await setup(page);
  let member = false;
  let groupReads = 0;
  let requests = 0;
  await page.route("**/.netlify/functions/prolific-access", (route) =>
    route.fulfill({
      json: member
        ? { status: "member" }
        : {
            status: "nonmember",
            projectId: "workspace-e2e",
            ownerEmail: "owner@example.invalid",
            requesterEmail: "scientist@example.invalid",
          },
    }),
  );
  await page.route("**/.netlify/functions/prolific-access-request", (route) => {
    requests++;
    return route.fulfill({ json: { status: "accepted" } });
  });
  await page.route(
    "**/.netlify/functions/prolific/participant-groups/**",
    (route) => {
      groupReads++;
      return route.fulfill({
        json: { results: [{ id: "joined-group", name: "testGroup" }] },
      });
    },
  );
  await compile(page);
  await expect(page.getByTestId("settled-compiles")).toHaveText("1");
  await page
    .getByRole("button", { name: "Complete fixture upload and activation" })
    .click();
  await page
    .getByRole("button", {
      name: "Request project access to create Prolific study",
    })
    .click();
  expect(requests).toBe(0);
  await page.screenshot({
    path: test.info().outputPath("group-access.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Send request", exact: true }).click();
  await expect(
    page.getByText(/Request accepted for email delivery/),
  ).toBeVisible();
  expect(requests).toBe(1);
  expect(groupReads).toBe(0);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Recheck Prolific access" }).click();
  await expect(
    page.getByRole("button", {
      name: "Request project access to create Prolific study",
    }),
  ).toBeVisible();
  expect(groupReads).toBe(0);
  member = true;
  await page.getByRole("button", { name: "Recheck Prolific access" }).click();
  await expect(
    page.getByText(
      "Recompile the study to validate its Prolific settings before creating a draft.",
    ),
  ).toBeVisible();
  expect(groupReads).toBe(0);
  await expect(
    page.getByRole("button", {
      name: "Complete fixture upload and activation",
    }),
  ).toHaveCount(0);
  await compile(page);
  await expect(page.getByTestId("settled-compiles")).toHaveText("2");
  await expect(
    page.getByRole("button", {
      name: "Complete fixture upload and activation",
    }),
  ).toBeVisible();
  expect(groupReads).toBe(1);
});

test("G6/G8 replacing input while groups are pending preserves the new compiled configuration", async ({
  page,
}) => {
  await setup(page);
  let firstStarted = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let reads = 0;
  let payload: any;
  await page.route(
    "**/.netlify/functions/prolific/participant-groups/**",
    async (route) => {
      reads++;
      const project = new URL(route.request().url()).searchParams.get(
        "project_id",
      );
      if (project === "workspace-e2e") {
        firstStarted = true;
        await gate;
        await route.fulfill({
          json: { results: [{ id: "stale-group", name: "testGroup" }] },
        });
      } else {
        expect(project).toBe("fresh-project");
        await route.fulfill({
          json: { results: [{ id: "fresh-group", name: "freshGroup" }] },
        });
      }
    },
  );
  await page.route("**/.netlify/functions/prolific/studies/*", (route) => {
    payload = route.request().postDataJSON();
    return route.fulfill({
      json: { id: "fresh-draft", status: "UNPUBLISHED" },
    });
  });
  try {
    await compile(page);
    await expect.poll(() => firstStarted).toBe(true);
    await compile(
      page,
      source
        .replaceAll("workspace-e2e", "fresh-project")
        .replaceAll("testGroup", "freshGroup"),
      "fresh-study.csv",
    );
    await expect(page.getByTestId("settled-compiles")).toHaveText("1");
    await expect(
      page.getByRole("button", {
        name: "Complete fixture upload and activation",
      }),
    ).toBeVisible();
    release();
    await expect(page.getByTestId("settled-compiles")).toHaveText("2");
    await page
      .getByRole("button", { name: "Complete fixture upload and activation" })
      .click();
    await page
      .getByRole("button", { name: "Create Prolific study to run online" })
      .click();
    await expect(
      page.getByRole("button", { name: "Open Prolific study" }),
    ).toBeVisible();
    expect(reads).toBe(2);
    const ids = payload.completion_codes
      .flatMap((code: any) => code.actions ?? [])
      .filter((action: any) => action.action === "ADD_TO_PARTICIPANT_GROUP")
      .map((action: any) => action.participant_group);
    expect(ids).toEqual(["fresh-group", "fresh-group"]);
    const saved = JSON.parse(
      await page.evaluate(
        () =>
          window.__EASYEYES_E2E__.repositories.compiled.files[
            ".easyeyes/prolific-study-config.json"
          ],
      ),
    );
    expect(saved).toMatchObject({
      prolificWorkspaceProjectId: "fresh-project",
      _prolific2CompletionPathAddToGroup: "freshGroup",
      _prolific2AbortedAddToGroup: "freshGroup",
    });
  } finally {
    release();
  }
});

test("U01 alias-only source stays inactive despite a saved token and authored groups", async ({
  page,
}) => {
  await setup(page);
  const calls: string[] = [];
  await page.route("**/.netlify/functions/prolific**", (route) => {
    calls.push(route.request().url());
    return route.abort();
  });
  await compile(
    page,
    sortSource(
      source.replace(
        "_online1RecruitmentService,Prolific",
        "_participantRecruitmentService,Prolific",
      ),
    ),
  );
  await page
    .getByRole("button", { name: "Complete fixture upload and activation" })
    .click();
  const running = page.getByTestId("running-actions");
  await expect(running.getByText(/skipped Prolific settings/)).toBeVisible();
  await expect(
    running.getByRole("button", { name: "Run", exact: true }),
  ).toBeEnabled();
  await expect(
    running.getByRole("button", { name: /Create Prolific study/ }),
  ).toHaveCount(0);
  expect(calls).toEqual([]);
});

test("U02 a rejected token shows recovery and blocks upload before group lookup", async ({
  page,
}) => {
  const browserErrors = await setup(page);
  let groups = 0;
  await page.route("**/.netlify/functions/prolific-access", (route) =>
    route.fulfill({ status: 401, json: { status: "invalid_token" } }),
  );
  await page.route(
    "**/.netlify/functions/prolific/participant-groups/**",
    (route) => {
      groups++;
      return route.abort();
    },
  );
  await compile(page);
  const tokenAlert = page.getByRole("alert", {
    name: "Prolific token needs attention",
  });
  await expect(
    tokenAlert.getByText(/Click Change Prolific token to enter your token/),
  ).toBeVisible();
  await expect(
    tokenAlert
      .locator("strong")
      .getByText("Change Prolific token", { exact: true }),
  ).toHaveCount(2);
  for (const text of [
    "Prolific",
    "Prolific API token",
    "_online1RecruitmentService",
    "?",
  ]) {
    await expect(
      tokenAlert.locator("strong").getByText(text, { exact: true }),
    ).toBeVisible();
  }
  await expect(
    page.getByRole("button", {
      name: "Complete fixture upload and activation",
    }),
  ).toHaveCount(0);
  expect(groups).toBe(0);
  expect(browserErrors.every((message) => message.includes("401"))).toBe(true);
  browserErrors.length = 0;
});
