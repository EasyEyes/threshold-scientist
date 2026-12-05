import { expect, Page, test } from "@playwright/test";
import {
  expectRunnableActions,
  repositoryState,
  selectStudy,
} from "./fixtures/scientistSession";

const actionArea = (page: Page) => page.getByTestId("running-actions");
let unexpectedBrowserErrors: string[];
let expectedBrowserErrors: RegExp[];

test.beforeEach(async ({ page }) => {
  unexpectedBrowserErrors = [];
  expectedBrowserErrors = [];
  page.on("pageerror", (error) => unexpectedBrowserErrors.push(error.message));
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      !expectedBrowserErrors.some((pattern) => pattern.test(message.text())) &&
      !(
        message
          .location()
          .url.endsWith("/.netlify/functions/prolific-access-request") &&
        /\b(?:401|503)\b/.test(message.text())
      )
    )
      unexpectedBrowserErrors.push(message.text());
  });
  await page.route("https://app.prolific.com/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "Prolific fake",
    }),
  );
  await page.route("**/.netlify/functions/prolific-access", (route) =>
    route.fulfill({ json: { status: "member" } }),
  );
  await page.goto("/compiler/");
});

test.afterEach(() => {
  expect(unexpectedBrowserErrors).toEqual([]);
});

test("newly compiled study shows stable, preparing, and ready states", async ({
  page,
}) => {
  let releaseDraft!: () => void;
  const release = new Promise<void>((resolve) => (releaseDraft = resolve));
  let draftPayload: Record<string, unknown> | undefined;
  await page.route("**/.netlify/functions/prolific/studies/", async (route) => {
    draftPayload = route.request().postDataJSON();
    await release;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ id: "new-study-123", status: "UNPUBLISHED" }),
    });
  });

  await expectRunnableActions(page);
  await expect(actionArea(page)).toHaveScreenshot("runnable-create.png");

  const popupPromise = page.waitForEvent("popup");
  await page
    .getByRole("button", { name: "Create Prolific study to run online" })
    .click();
  const popup = await popupPromise;
  const preparing = page.getByRole("button", {
    name: "Preparing Prolific study…",
  });
  await expect(preparing).toBeDisabled();
  await expect(actionArea(page)).toHaveScreenshot("preparing.png");

  releaseDraft();
  await expect(
    page.getByRole("button", { name: "Open Prolific study" }),
  ).toBeVisible();
  await expect(popup).toHaveURL(/new-study-123$/);
  await expect(actionArea(page)).toHaveScreenshot("ready.png");
  expect(draftPayload).toMatchObject({
    name: "Newly compiled study",
    total_available_places: 20,
  });
  const repository = await repositoryState(page, "newlyCompiled");
  expect(repository.files["ProlificStudyId.txt"]).toBe("new-study-123");
});

test("reopening a study with an ID opens it without creating a draft", async ({
  page,
}) => {
  let posts = 0;
  await page.route("**/.netlify/functions/prolific/studies/", (route) => {
    posts += 1;
    return route.abort();
  });
  await selectStudy(page, "Study with existing ID");
  await expect(
    page.getByRole("button", { name: "Run", exact: true }),
  ).toBeVisible();
  const popupPromise = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Open Prolific study" }).click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL(/existing-123$/);
  expect(posts).toBe(0);
  expect((await repositoryState(page, "existing")).commits).toHaveLength(0);
});

test("reopening without an ID uses the selected repository config", async ({
  page,
}) => {
  let payload: Record<string, unknown> | undefined;
  await page.route("**/.netlify/functions/prolific/studies/", async (route) => {
    payload = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ id: "study-b-123", status: "UNPUBLISHED" }),
    });
  });
  await selectStudy(page, "Study without ID");
  await expectRunnableActions(page);
  const popupPromise = page.waitForEvent("popup");
  await page
    .getByRole("button", { name: "Create Prolific study to run online" })
    .click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL(/study-b-123$/);
  expect(payload).toMatchObject({
    name: "Selected study B",
    external_study_url: expect.stringContaining("run.invalid/study-b"),
  });
  const repository = await repositoryState(page, "missing");
  expect(repository.files["recruitmentServiceConfig.csv"]).toContain(
    "Prolific",
  );
  expect(repository.files["ProlificStudyId.txt"]).toBe("study-b-123");
});

test("switching studies does not reuse a prepared ID", async ({ page }) => {
  await selectStudy(page, "Study with existing ID");
  const firstPopup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Open Prolific study" }).click();
  await firstPopup;
  await expect(
    page.getByRole("button", { name: "Open Prolific study" }),
  ).toBeVisible();

  await selectStudy(page, "Study without ID");
  await expect(
    page.getByRole("button", { name: "Create Prolific study to run online" }),
  ).toBeVisible();
});

test("a follow-up study creates a draft only after the previous study is found", async ({
  page,
}) => {
  expectedBrowserErrors.push(
    /^Prolific study creation Error: _prolific3ParticipantInPreviousStudyInclude could not find/,
  );
  let previousStudyVisible = false;
  const draftPayloads: object[] = [];
  await page.route(
    "**/.netlify/functions/prolific/projects/workspace-e2e/studies/",
    (route) =>
      route.fulfill({
        json: {
          results: previousStudyVisible
            ? [{ id: "previous-study-123", internal_name: "ColorRSVP17" }]
            : [],
        },
      }),
  );
  await page.route("**/.netlify/functions/prolific/studies/", (route) => {
    draftPayloads.push(route.request().postDataJSON());
    return route.fulfill({
      json: { status: "UNPUBLISHED", id: "follow-up-123" },
    });
  });

  await selectStudy(page, "Follow-up study");
  const create = page.getByRole("button", {
    name: "Create Prolific study to run online",
  });
  const firstPopup = page.waitForEvent("popup");
  await create.click();
  const popup = await firstPopup;
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    'could not find the previous study "ColorRsvp17"',
  );
  await expect.poll(() => popup.isClosed()).toBe(true);
  expect(draftPayloads).toHaveLength(0);
  expect(
    (await repositoryState(page, "followUp")).files["ProlificStudyId.txt"],
  ).toBeUndefined();

  await dialog.getByRole("button", { name: "OK" }).click();
  previousStudyVisible = true;
  const retryPopup = page.waitForEvent("popup");
  await create.click();
  await expect(await retryPopup).toHaveURL(/follow-up-123$/);
  expect(draftPayloads).toEqual([
    expect.objectContaining({
      filters: [
        {
          filter_id: "previous_studies_allowlist",
          selected_values: ["previous-study-123"],
        },
      ],
    }),
  ]);
  expect(
    (await repositoryState(page, "followUp")).files["ProlificStudyId.txt"],
  ).toBe("follow-up-123");
});

test("a draft server error tells the scientist to check Prolific before retrying", async ({
  page,
}) => {
  expectedBrowserErrors.push(
    /^Prolific study creation Error: EasyEyes could not confirm whether Prolific created the draft/,
    /^Failed to load resource: the server responded with a status of 500/,
  );
  let posts = 0;
  await page.route("**/.netlify/functions/prolific/studies/", (route) => {
    posts++;
    return route.fulfill({
      status: 500,
      json: { error: "The operation was aborted." },
    });
  });

  const create = page.getByRole("button", {
    name: "Create Prolific study to run online",
  });
  const popup = page.waitForEvent("popup");
  await create.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    "Check your Prolific project before retrying",
  );
  await expect.poll(async () => (await popup).isClosed()).toBe(true);
  expect(posts).toBe(1);
  expect(
    (await repositoryState(page, "newlyCompiled")).files["ProlificStudyId.txt"],
  ).toBeUndefined();
  await dialog.getByRole("button", { name: "OK" }).click();
  await expect(create).toBeEnabled();
});

test("legacy study reports unavailable settings without mutation", async ({
  page,
}) => {
  expectedBrowserErrors.push(
    /^Prolific study creation Error: Prolific study settings unavailable\./,
  );
  let posts = 0;
  await page.route("**/.netlify/functions/prolific/studies/", (route) => {
    posts += 1;
    return route.abort();
  });
  await selectStudy(page, "Legacy study");
  await expectRunnableActions(page);
  const popupPromise = page.waitForEvent("popup");
  await page
    .getByRole("button", { name: "Create Prolific study to run online" })
    .click();
  const popup = await popupPromise;
  await expect.poll(() => popup.isClosed()).toBe(true);
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Prolific study settings unavailable");
  await expect(dialog).toHaveScreenshot("legacy-settings-unavailable.png");
  expect(posts).toBe(0);
  expect((await repositoryState(page, "legacy")).commits).toHaveLength(0);
});

test("unavailable study hides both actions", async ({ page }) => {
  await selectStudy(page, "Unavailable study");
  await expect(
    page.getByRole("button", { name: "Run", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /Prolific study to run online/ }),
  ).toHaveCount(0);
});

test("A2, A6–A8: requests access, retries with its note, and rechecks membership", async ({
  page,
}) => {
  let member = false;
  let submits = 0;
  await page.route("**/.netlify/functions/prolific-access", async (route) => {
    const { projectId } = route.request().postDataJSON();
    await route.fulfill({
      json: member
        ? { status: "member" }
        : {
            status: "nonmember",
            projectId,
            requesterEmail: "scientist@example.com",
            ownerEmail: "owner@example.com",
          },
    });
  });
  await page.route(
    "**/.netlify/functions/prolific-access-request",
    async (route) => {
      submits += 1;
      expect(route.request().postDataJSON()).toEqual({
        projectId: expect.any(String),
        note: "Please add me.",
      });
      await route.fulfill({
        status: submits === 1 ? 503 : 200,
        json: { status: submits === 1 ? "unavailable" : "accepted" },
      });
    },
  );
  await selectStudy(page, "Study without ID");
  await page
    .getByRole("button", {
      name: "Request project access to create Prolific study",
    })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Request Prolific project access",
  });
  await expect(dialog).toContainText("_prolific1ProjectID");
  await expect(dialog).toContainText("owner@example.com");
  await expect(dialog).toContainText("scientist@example.com");
  await expect(dialog).toHaveScreenshot("request-access.png");
  expect(submits).toBe(0);
  const note = dialog.getByLabel("Optional note");
  await note.fill("Please add me.");
  const send = dialog.getByRole("button", { name: "Send request" });
  await send.click();
  const failure = page.getByRole("dialog", {
    name: "Request could not be confirmed",
  });
  await expect(failure.locator(".swal2-error")).toBeVisible();
  await expect(failure).toContainText("Try again.");
  await failure.getByRole("button", { name: "OK" }).click();
  await expect(note).toHaveValue("Please add me.");
  await send.click();
  await expect(dialog).toHaveCount(0);
  const success = page.getByRole("dialog", { name: "Request accepted" });
  await expect(success).toContainText(
    "Request accepted for email delivery. Recheck your access after you join the workspace.",
  );
  await expect(success.locator(".swal2-success")).toBeVisible();
  await success.getByRole("button", { name: "OK" }).click();
  member = true;
  await page.getByRole("button", { name: "Recheck Prolific access" }).click();
  await expect(
    page.getByRole("button", { name: "Create Prolific study to run online" }),
  ).toBeVisible();
  expect(submits).toBe(2);
});

for (const [outcome, title, icon] of [
  ["member", "You already have workspace access", "info"],
  ["invalid_token", "Prolific API token rejected", "error"],
]) {
  test(`A6–A8: send reports ${outcome} and rechecks access`, async ({
    page,
  }) => {
    let submitted = false;
    await page.route("**/.netlify/functions/prolific-access", (route) =>
      route.fulfill({
        json: submitted
          ? { status: outcome }
          : {
              status: "nonmember",
              projectId: route.request().postDataJSON().projectId,
              requesterEmail: "scientist@example.com",
              ownerEmail: "owner@example.com",
            },
      }),
    );
    await page.route(
      "**/.netlify/functions/prolific-access-request",
      (route) => {
        submitted = true;
        return route.fulfill({
          status: outcome === "invalid_token" ? 401 : 200,
          json: { status: outcome },
        });
      },
    );
    await selectStudy(page, "Study without ID");
    await page
      .getByRole("button", {
        name: "Request project access to create Prolific study",
      })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Request Prolific project access",
    });
    await dialog.getByRole("button", { name: "Send request" }).click();
    const alert = page.getByRole("dialog", { name: title });
    await expect(alert.locator(`.swal2-${icon}`)).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await alert.getByRole("button", { name: "OK" }).click();
    if (outcome === "member") {
      await expect(
        page.getByRole("button", {
          name: "Create Prolific study to run online",
        }),
      ).toBeVisible();
    } else {
      await expect(
        actionArea(page).getByText(
          "Update your Prolific API token in EasyEyes and recheck access.",
        ),
      ).toBeVisible();
    }
  });
}

test("A3–A5: pending and unavailable checks preserve Run and ignore a previous study", async ({
  page,
}) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => (release = resolve));
  let started!: () => void;
  const requestStarted = new Promise<void>((resolve) => (started = resolve));
  await expectRunnableActions(page);
  await page.route("**/.netlify/functions/prolific-access", async (route) => {
    started();
    await pending;
    await route.fulfill({ json: { status: "unavailable" } });
  });
  await selectStudy(page, "Study without ID");
  await requestStarted;
  await expect(page.getByText("Checking Prolific access…")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Run", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Download results" }),
  ).toBeEnabled();

  await selectStudy(page, "Study with existing ID");
  release();
  await expect(
    page.getByRole("button", { name: "Open Prolific study" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "We couldn’t verify your Prolific project access. If this continues, contact EasyEyes team.",
    ),
  ).toHaveCount(0);

  await selectStudy(page, "Study without ID");
  await expect(
    page.getByText(
      "We couldn’t verify your Prolific project access. If this continues, contact EasyEyes team.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Run", exact: true }),
  ).toBeEnabled();
  await page.route("**/.netlify/functions/prolific-access", (route) =>
    route.fulfill({ json: { status: "outside" } }),
  );
  await page.getByRole("button", { name: "Recheck Prolific access" }).click();
  await expectRunnableActions(page);
});

test("A5: closing a sending dialog ignores a late access response", async ({
  page,
}) => {
  let checks = 0;
  let submits = 0;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/.netlify/functions/prolific-access", (route) => {
    checks += 1;
    return route.fulfill({
      json: {
        status: "nonmember",
        projectId: route.request().postDataJSON().projectId,
        requesterEmail: "scientist@example.com",
        ownerEmail: "owner@example.com",
      },
    });
  });
  await page.route(
    "**/.netlify/functions/prolific-access-request",
    async (route) => {
      submits += 1;
      expect(route.request().postDataJSON().note).toBe("");
      await pending;
      await route.fulfill({ json: { status: "member" } });
    },
  );
  await selectStudy(page, "Study without ID");
  const requestAccess = page.getByRole("button", {
    name: "Request project access to create Prolific study",
  });
  await requestAccess.click();
  const dialog = page.getByRole("dialog");
  const send = dialog.getByRole("button", { name: "Send request" });
  await send.click();
  await expect.poll(() => submits).toBe(1);
  await expect(send).toBeDisabled();
  const checksBeforeClose = checks;
  await dialog.getByRole("button", { name: "Close" }).click();
  release();
  await expect(dialog).toHaveCount(0);
  await requestAccess.click();
  await expect(dialog.getByText("Sending request…")).toHaveCount(0);
  expect(submits).toBe(1);
  expect(checks).toBe(checksBeforeClose);
});

test("A5: switching the Prolific token invalidates an outstanding lookup", async ({
  page,
}) => {
  await expectRunnableActions(page);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => (release = resolve));
  let started!: () => void;
  const previousLookup = new Promise<void>((resolve) => (started = resolve));
  await page.route("**/.netlify/functions/prolific-access", async (route) => {
    const token = route.request().headers().authorization;
    if (token === "Token replacement-token") {
      await route.fulfill({ json: { status: "member" } });
      return;
    }
    expect(token).toBe("Token e2e-prolific-token");
    started();
    await pending;
    await route.fulfill({
      json: {
        status: "nonmember",
        projectId: route.request().postDataJSON().projectId,
        requesterEmail: "old-scientist@example.com",
        ownerEmail: "owner@example.com",
      },
    });
  });

  await selectStudy(page, "Study without ID");
  await previousLookup;
  await page.evaluate(() =>
    window.__EASYEYES_E2E__.setProlificToken("replacement-token"),
  );
  await expectRunnableActions(page);
  release();
  await expect(
    page.getByRole("button", {
      name: "Request project access to create Prolific study",
    }),
  ).toHaveCount(0);
});

test("A7: unconfirmed Mailtrap delivery preserves the note and disables resending", async ({
  page,
}) => {
  await page.route("**/.netlify/functions/prolific-access", (route) =>
    route.fulfill({
      json: {
        status: "nonmember",
        projectId: route.request().postDataJSON().projectId,
        requesterEmail: "scientist@example.com",
        ownerEmail: "owner@example.com",
      },
    }),
  );
  await page.route("**/.netlify/functions/prolific-access-request", (route) =>
    route.fulfill({ json: { status: "delivery_unconfirmed" } }),
  );
  await selectStudy(page, "Study without ID");
  await page
    .getByRole("button", {
      name: "Request project access to create Prolific study",
    })
    .click();
  const dialog = page.getByRole("dialog");
  const note = dialog.getByLabel("Optional note");
  await note.fill("Please add me.");
  const send = dialog.getByRole("button", { name: "Send request" });
  await send.click();
  const warning = page.getByRole("dialog", {
    name: "Email delivery could not be confirmed",
  });
  await expect(warning.locator(".swal2-warning")).toBeVisible();
  await expect(warning).toContainText(
    "Check with the project owner before sending another request.",
  );
  await warning.getByRole("button", { name: "OK" }).click();
  await expect(note).toHaveValue("Please add me.");
  await expect(send).toHaveCount(0);
});
