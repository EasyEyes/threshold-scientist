/** @jest-environment node */
import fs from "node:fs";
import path from "node:path";
import Papa from "papaparse";
import { prepareExperimentFileForThreshold } from "../../threshold/preprocess/main";
import { loadGlossaryForTests } from "../../threshold/tests/helpers/glossary";
import { initGlossary } from "../../threshold/parameters/glossaryRegistry";
import { loadPhrasesForTests } from "../../threshold/tests/helpers/phrases";
import { createProlificStudyConfig } from "../components/prolificStudyConfig";
import { prolificCreateDraft } from "../components/prolificIntegration";

const baseRows = Papa.parse(
  fs.readFileSync(
    path.join(
      __dirname,
      "../../threshold/examples/tables/minimalExperiment.csv",
    ),
    "utf8",
  ),
  { skipEmptyLines: true },
).data;

let activeGlossary;
beforeAll(async () => {
  activeGlossary = await loadGlossaryForTests();
  await loadPhrasesForTests();
});
afterEach(() => {
  jest.restoreAllMocks();
  initGlossary(activeGlossary);
});

async function compileAndReopen(rows, user = { currentExperiment: {} }) {
  // Glossary 50.3 no longer lists the legacy alias. Register its canonical
  // definition for these compatibility scenarios, without changing validation
  // policy or masking errors for any other input.
  if (rows.some(([name]) => name === "_online3DeviceKind")) {
    initGlossary({
      ...activeGlossary,
      glossary: {
        ...activeGlossary.glossary,
        _online3DeviceKind: {
          ...activeGlossary.glossary._prolific2DeviceKind,
          name: "_online3DeviceKind",
        },
      },
    });
  }
  const callback = jest.fn();
  const data = [
    ...baseRows,
    ["_online1RecruitmentService", "Prolific", ""],
    ["_online2Minutes", "10", ""],
    ["_online2Pay", "2", ""],
    ["_prolific1ProjectID", "test-project", ""],
    ...rows,
  ].sort((a, b) => a[0].localeCompare(b[0]));
  await prepareExperimentFileForThreshold(
    { data, errors: [], meta: {} },
    user,
    [],
    {},
    callback,
    "node",
    false,
    "defaults.csv",
  );
  expect(callback).toHaveBeenCalledTimes(1);
  const alerts = callback.mock.calls[0][8];
  expect(alerts.filter(({ kind }) => kind === "error")).toEqual([]);
  expect(callback.mock.calls[0][7].length).toBeGreaterThan(0);
  return JSON.parse(
    JSON.stringify(createProlificStudyConfig(user.currentExperiment)),
  );
}

async function draftBody(config) {
  const requests = [];
  jest.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
    if (String(url).includes("filter-sets")) {
      return {
        ok: true,
        json: async () => ({
          results: [{ id: "saved-set-id", name: "Saved QA audience" }],
        }),
      };
    }
    requests.push({ url, options });
    return {
      ok: true,
      json: async () => ({ id: "unpublished-study", status: "UNPUBLISHED" }),
    };
  });
  await prolificCreateDraft(
    { ...config, experimentUrl: "https://example.com/study" },
    "defaults",
    "complete",
    "incompatible",
    "aborted",
    "test-token",
  );
  const post = requests.find(({ options }) => options?.method === "POST");
  expect(post.url).toBe("/.netlify/functions/prolific/studies/");
  return JSON.parse(post.options.body);
}

const scenarios = [
  ["omitted rows", [], "desktop", "0, 100"],
  [
    "blank cells",
    [
      ["_prolific2DeviceKind", "", ""],
      ["_prolific3ApprovalRate", "", ""],
    ],
    "desktop",
    "0, 100",
  ],
  [
    "explicit defaults",
    [
      ["_prolific2DeviceKind", "desktop", ""],
      ["_prolific3ApprovalRate", "0, 100", ""],
    ],
    "desktop",
    "0, 100",
  ],
  [
    "explicit non-defaults",
    [
      ["_prolific2DeviceKind", "desktop, tablet", ""],
      ["_prolific3ApprovalRate", "90, 100", ""],
    ],
    "desktop, tablet",
    "90, 100",
  ],
  [
    "legacy-only device",
    [["_online3DeviceKind", "tablet", ""]],
    "tablet",
    "0, 100",
  ],
  [
    "canonical device wins over legacy",
    [
      ["_prolific2DeviceKind", "desktop", ""],
      ["_online3DeviceKind", "tablet", ""],
    ],
    "desktop",
    "0, 100",
  ],
  [
    "blank canonical device allows explicit legacy",
    [
      ["_prolific2DeviceKind", "", ""],
      ["_online3DeviceKind", "tablet", ""],
    ],
    "tablet",
    "0, 100",
  ],
];

it.each(scenarios)(
  "persists effective settings and posts them after reopen: %s",
  async (_, rows, device, approval) => {
    const saved = await compileAndReopen(rows);
    expect({
      device: saved._prolific2DeviceKind,
      approval: saved._prolific3ApprovalRate?.trim(),
    }).toEqual({ device, approval });
    const body = await draftBody(saved);
    expect(body.device_compatibility).toEqual(
      device.split(",").map((v) => v.trim()),
    );
    const [lower, upper] = approval.split(",").map(Number);
    expect(body.filters).toContainEqual({
      filter_id: "approval_rate",
      selected_range: { lower, upper },
    });
  },
);

it("persists defaults but preserves saved screener-set behavior after reopening", async () => {
  const saved = await compileAndReopen([
    ["_prolific2ScreenerSet", "Saved QA audience", ""],
  ]);
  expect(saved._prolific2DeviceKind).toBe("desktop");
  expect(saved._prolific3ApprovalRate.trim()).toBe("0, 100");
  const body = await draftBody(saved);
  expect(body.device_compatibility).toEqual(["desktop"]);
  expect(body.filter_set_id).toBe("saved-set-id");
  expect(body.filters).toEqual([]);
});

it("keeps older saved configurations without these fields unchanged", async () => {
  const oldSavedConfig = JSON.parse(
    JSON.stringify(
      createProlificStudyConfig({
        participantRecruitmentServiceName: "Prolific",
        _online2Pay: "2",
        _participantDurationMinutes: "10",
      }),
    ),
  );
  expect(oldSavedConfig).not.toHaveProperty("_prolific2DeviceKind");
  expect(oldSavedConfig).not.toHaveProperty("_prolific3ApprovalRate");
  const body = await draftBody(oldSavedConfig);
  expect(body.device_compatibility).toEqual([]);
  expect(body.filters).not.toEqual(
    expect.arrayContaining([
      expect.objectContaining({ filter_id: "approval_rate" }),
    ]),
  );
});

it("recompiles the same experiment with omitted rows without keeping previous explicit values", async () => {
  const user = { currentExperiment: { titleOfStudy: "Preserved title" } };
  await compileAndReopen(
    [
      ["_prolific2DeviceKind", "desktop, tablet", ""],
      ["_prolific3ApprovalRate", "90, 100", ""],
    ],
    user,
  );
  const reopened = await compileAndReopen([], user);
  expect(reopened.titleOfStudy).toBe("Preserved title");
  expect(reopened._prolific2DeviceKind).toBe("desktop");
  expect(reopened._prolific3ApprovalRate.trim()).toBe("0, 100");
  const body = await draftBody(reopened);
  expect(body.device_compatibility).toEqual(["desktop"]);
  expect(body.filters).toContainEqual({
    filter_id: "approval_rate",
    selected_range: { lower: 0, upper: 100 },
  });
});

it("resolves defaults from the active glossary instead of hard-coded values", async () => {
  initGlossary({
    ...activeGlossary,
    glossary: {
      ...activeGlossary.glossary,
      _prolific2DeviceKind: {
        ...activeGlossary.glossary._prolific2DeviceKind,
        default: "tablet",
      },
      _prolific3ApprovalRate: {
        ...activeGlossary.glossary._prolific3ApprovalRate,
        default: "80, 100",
      },
    },
  });
  const saved = await compileAndReopen([]);
  expect(saved._prolific2DeviceKind).toBe("tablet");
  expect(saved._prolific3ApprovalRate.trim()).toBe("80, 100");
  const body = await draftBody(saved);
  expect(body.device_compatibility).toEqual(["tablet"]);
  expect(body.filters).toContainEqual({
    filter_id: "approval_rate",
    selected_range: { lower: 80, upper: 100 },
  });
});

it("keeps older saved explicit values when building a request without recompilation", async () => {
  const saved = JSON.parse(
    JSON.stringify(
      createProlificStudyConfig({
        _prolific2DeviceKind: "tablet",
        _prolific3ApprovalRate: "90, 100",
        _online2Pay: "2",
        _participantDurationMinutes: "10",
      }),
    ),
  );
  const body = await draftBody(saved);
  expect(body.device_compatibility).toEqual(["tablet"]);
  expect(body.filters).toContainEqual({
    filter_id: "approval_rate",
    selected_range: { lower: 90, upper: 100 },
  });
});
