const state = () => window.__EASYEYES_E2E__;

// The diagnostics fixture renders Table but must never upload a study.
const unexpectedCompileAction = () => {
  throw new Error("Study uploads are not configured in the E2E harness.");
};
export const manuallySetSwalTitle = (...args) =>
  state().groupValidation ? undefined : unexpectedCompileAction(...args);
export const searchRepoNameMatches = (...args) =>
  state().groupValidation
    ? Promise.resolve([])
    : unexpectedCompileAction(...args);
export const fetchPhraseFileFromResources = unexpectedCompileAction;
export const copyUser = (user) =>
  state().groupValidation
    ? { ...user, currentExperiment: { ...user.currentExperiment } }
    : unexpectedCompileAction();
export const setRepoName = unexpectedCompileAction;
export const gatherGeneratedFileActions = unexpectedCompileAction;
export const gatherUserUploadedFileActions = unexpectedCompileAction;
export const gatherRequestedResourceActions = unexpectedCompileAction;

export const getDataFolderCsvLength = async () => [0, false];
export const getAllProjects = async () => [];
export const runExperiment = async () => ({ newStatus: "RUNNING" });
export const getRetryDelayMs = () => 0;
export const downloadCommonResources = async () => {};
export const downloadDataFolder = async (_user, project, enrichResults) => {
  const files = { "participant.results.csv": "session,response\n1,A" };
  await enrichResults?.(project.name, {
    file: (name, content) => {
      files[name] = content;
    },
  });
  state().resultDownloads?.push({ repositoryId: project.id, files });
};
export const getExperimentStatus = async () => "RUNNING";

export const getProlificStudyId = async (_user, repositoryId) =>
  state().repositories[repositoryId].files["ProlificStudyId.txt"] ?? null;

export const createProlificStudyIdFile = async (
  activeExperiment,
  _user,
  studyId,
) => {
  const repository = state().repositories[activeExperiment.id];
  repository.files["ProlificStudyId.txt"] = studyId;
  repository.commits.push({ action: "create", path: "ProlificStudyId.txt" });
};

export const generateAndUploadCompletionURL = async (activeExperiment) => {
  const repository = state().repositories[activeExperiment.id];
  repository.files["recruitmentServiceConfig.csv"] =
    "name,Prolific\ncode,COMPLETE\nincompatible-completion-code,INCOMPATIBLE\naborted-completion-code,ABORTED\nurl,https://app.prolific.com/submissions/complete?cc=COMPLETE\nprolificWorkspace,true";
  repository.commits.push({
    action: "create",
    path: "recruitmentServiceConfig.csv",
  });
  return {
    code: "COMPLETE",
    incompatibleCompletionCode: "INCOMPATIBLE",
    abortedCompletionCode: "ABORTED",
  };
};

// App is imported for its real upload-completion handoff only. These other
// account/resource operations remain forbidden in this deterministic fixture.
export const getCompatibilityRequirementsForProject = unexpectedCompileAction;
export const getOriginalFileNameForProject = unexpectedCompileAction;
export const getRecruitmentServiceConfig = unexpectedCompileAction;
export const getDurationForProject = unexpectedCompileAction;
export const getLanguageInfoForProject = unexpectedCompileAction;
export const getProlificStudyConfig = unexpectedCompileAction;
export const getCommonResourcesNames = unexpectedCompileAction;
export * from "../../../threshold/preprocess/gitlabUtils";
