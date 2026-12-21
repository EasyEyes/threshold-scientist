import { validateProlificCompile } from "../components/prolificEligibility";
import { checkProlificGroupAccess } from "../components/ProlificAccessAction";
import { resolveProlificParticipantGroups } from "../components/prolificMetadata";

jest.mock("../components/ProlificAccessAction", () => ({
  checkProlificGroupAccess: jest.fn(),
}));
jest.mock("../components/prolificMetadata", () => ({
  resolveProlificParticipantGroups: jest.fn(),
}));

const study = {
  service: "Prolific",
  projectId: "project",
  completionGroup: "group",
  abortedGroup: "",
};

beforeEach(() => jest.resetAllMocks());

test.each([null, "saved"])(
  "none allows compilation without Prolific checks with token %j",
  async (token) => {
    const result = await validateProlificCompile(
      { ...study, service: "none" },
      token,
    );
    expect(result).toEqual({ eligible: false, alerts: [] });
    expect(checkProlificGroupAccess).not.toHaveBeenCalled();
    expect(resolveProlificParticipantGroups).not.toHaveBeenCalled();
  },
);

test.each(["", "Pavlovia"])(
  "U01: compilation is blocked for recruitment service %j",
  async (service) => {
    const result = await validateProlificCompile(
      { ...study, service },
      "saved",
    );
    expect(result.eligible).toBe(false);
    expect(result.alerts[0].kind).toBe("error");
    expect(checkProlificGroupAccess).not.toHaveBeenCalled();
    expect(resolveProlificParticipantGroups).not.toHaveBeenCalled();
  },
);

test("U02: rejected credentials stop before dependent validation", async () => {
  checkProlificGroupAccess.mockResolvedValue({ status: "invalid_token" });
  const result = await validateProlificCompile(study, "saved");
  expect(result.alerts[0]).toMatchObject({
    kind: "error",
    name: "Prolific token needs attention",
    message: expect.stringContaining("<strong>Change Prolific token</strong>"),
  });
  expect(resolveProlificParticipantGroups).not.toHaveBeenCalled();
});

test("U03–U05: project access and outages block compilation until a fresh attempt succeeds", async () => {
  checkProlificGroupAccess
    .mockResolvedValueOnce({ status: "nonmember" })
    .mockRejectedValueOnce(new Error("upstream error"))
    .mockResolvedValueOnce({ status: "member" });
  resolveProlificParticipantGroups.mockResolvedValue({ completionId: "id" });
  const skipped = await validateProlificCompile(study, "saved");
  const unavailable = await validateProlificCompile(study, "saved");
  expect(skipped.alerts[0].kind).toBe("error");
  expect(unavailable.alerts[0].kind).toBe("error");
  expect(resolveProlificParticipantGroups).not.toHaveBeenCalled();
  await expect(validateProlificCompile(study, "saved")).resolves.toMatchObject({
    eligible: true,
    groups: { completionId: "id" },
  });
  expect(resolveProlificParticipantGroups).toHaveBeenCalledTimes(1);
});

test("U02 and D2: missing token stops locally, then malformed project checks identity only", async () => {
  const withoutToken = await validateProlificCompile(study, null);
  expect(withoutToken.alerts[0]).toMatchObject({
    kind: "error",
    name: "Prolific token needs attention",
    message: expect.stringContaining("<strong>Connect to Prolific</strong>"),
  });
  expect(checkProlificGroupAccess).not.toHaveBeenCalled();

  checkProlificGroupAccess.mockResolvedValue({ status: "authenticated" });
  const invalidProject = await validateProlificCompile(
    { ...study, projectId: "../bad" },
    "saved",
  );
  expect(checkProlificGroupAccess).toHaveBeenCalledWith(
    "saved",
    undefined,
    undefined,
  );
  expect(invalidProject.alerts[0]).toMatchObject({
    kind: "error",
    parameters: ["_online2ProlificProjectID"],
  });
  expect(resolveProlificParticipantGroups).not.toHaveBeenCalled();
});

test("U08 a late group verification cannot publish IDs after cancellation", async () => {
  checkProlificGroupAccess.mockResolvedValue({ status: "member" });
  const controller = new AbortController();
  resolveProlificParticipantGroups.mockImplementation(async () => {
    controller.abort();
    return { completionId: "late-id" };
  });
  const result = await validateProlificCompile(
    study,
    "saved",
    controller.signal,
  );
  expect(result.groups).toBeUndefined();
  expect(result.eligible).toBe(false);
});
