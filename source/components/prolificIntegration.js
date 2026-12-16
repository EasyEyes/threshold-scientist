import {
  COCHLEAR_PROLIFIC_MAPPING,
  COMPLETION_CODE_ACTION,
  COMPLETION_CODE_TYPE,
  DYSLEXIA_QUESTION_PROLIFIC_MAPPING,
  FLUENT_LANGUAGE_INDEX_PROLIFIC_MAPPING,
  HEARING_QUESTION_PROLIFIC_MAPPING,
  LANGUAGE_DISORDER_PROLIFIC_MAPPING,
  LANGUAGE_INDEX_PROLIFIC_MAPPING,
  LOCATION_INDEX_PROLIFIC_MAPPING,
  MUSIC_EXPERIENCE_PROLIFIC_MAPPING,
  OPERATING_SYSTEM_PROLIFIC_MAPPING,
  PRIMARY_LANGUAGE_INDEX_PROLIFIC_MAPPING,
  SIMULATED_EXPERIENCE_PROLIFIC_MAPPING,
  VISION_CORRECTION_PROLIFIC_MAPPING,
  VISION_QUESTION_PROLIFIC_MAPPING,
  VR_HEADSET_FREQUENCY_PROLIFIC_MAPPING,
  VR_HEADSET_USAGE_PROLIFIC_MAPPING,
} from "./prolificConstants";
import { captureError } from "../sentry";
import {
  isProjectAccessError,
  prolificStudyCreationError,
} from "./prolificErrors";
import { getGlossary } from "../../threshold/parameters/glossaryRegistry";
import {
  getProlificGroupResolution,
  setProlificGroupResolution,
  resolveProlificParticipantGroups,
} from "./prolificMetadata";
import { checkProlificGroupAccess } from "./ProlificAccessAction";

const prolificStudySubmissionStatus = {
  RESERVED: "RESERVED",
  ACTIVE: "ACTIVE",
  "TIME-OUT": "TIME-OUT",
  "AWAITING REVIEW": "AWAITING REVIEW",
  APPROVED: "APPROVED",
  RETURNED: "RETURNED",
  REJECTED: "REJECTED",
};

export const getProlificAccount = async (token) => {
  const headers = new Headers();
  headers.append("authorization", `Token ${token}`);

  const requestOptions = {
    method: "GET",
    headers: headers,
    redirect: "follow",
  };

  const response = await fetch(
    "/.netlify/functions/prolific/users/me/",
    requestOptions,
  )
    .then((response) => {
      return response.json();
    })
    .catch((error) =>
      captureError(error, "Prolific Get Account", { endpoint: "users/me" }),
    );

  if (response) return response;
};

const fetchProlificResults = async (token, url) => {
  const response = await fetch(url, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      authorization: `Token ${token}`,
    },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const data = await response.json();
  if (!Array.isArray(data?.results)) {
    throw new Error("Unexpected Prolific list response");
  }
  return data.results;
};

const previousStudyIncludeParameter =
  "_prolific3ParticipantInPreviousStudyInclude";

const previousStudyExcludeParameter =
  "_prolific3ParticipantInPreviousStudyExclude";
const completedStudiesParameter = "_prolific3AllowCompletedStudies";
// Prolific settings saved by compiles before the rename use this key.
const legacyCompletedStudiesParameter = "_prolific3AllowCompletedExperiment";
const screenerSetParameter = "_prolific2ScreenerSet";
const completionGroupParameter = "_prolific2CompletionPathAddToGroup";
const abortedGroupParameter = "_prolific2AbortedAddToGroup";
const incompatibilityReturnParameter = "_prolific3IncompatibilityReturn";
const incompatibilityPaymentParameter = "_prolific3IncompatibilityPayment";
const incompatibilityMaxProportionParameter =
  "_prolific3IncompatibilityMaxProportion";

// Studies compiled before these parameters existed keep the custom path.
const incompatibleCompletionCodeSettings = (prolificConfig, reward, places) => {
  const mode =
    String(prolificConfig[incompatibilityReturnParameter] ?? "").trim() ||
    "customPath";
  if (mode === "customPath") {
    return {
      code_type: COMPLETION_CODE_TYPE.INCOMPATIBLE_DEVICE,
      actions: [
        {
          action: COMPLETION_CODE_ACTION.REQUEST_RETURN,
          return_reason: "Incompatible device",
        },
      ],
    };
  }
  if (mode !== "screenOut") {
    throw new Error(
      `${incompatibilityReturnParameter} must be customPath or screenOut, not "${mode}".`,
    );
  }

  const paymentValue = String(
    prolificConfig[incompatibilityPaymentParameter] ?? "",
  ).trim();
  const payment = paymentValue === "" ? 0.5 : Number(paymentValue);
  const screenOutReward = Math.round(payment * 100);
  if (!Number.isFinite(payment) || screenOutReward <= 0) {
    throw new Error(
      `${incompatibilityPaymentParameter} must be a positive amount in USD, not "${paymentValue}".`,
    );
  }
  if (screenOutReward >= reward) {
    throw new Error(
      `${incompatibilityPaymentParameter} (${(screenOutReward / 100).toFixed(
        2,
      )} USD) must be less than the study payment (${(reward / 100).toFixed(
        2,
      )} USD) set by _online2Pay and _online2PayPerHour. Prolific requires the screen-out payment to be smaller.`,
    );
  }

  const proportionValue = String(
    prolificConfig[incompatibilityMaxProportionParameter] ?? "",
  ).trim();
  const proportion = proportionValue === "" ? 1 : Number(proportionValue);
  if (!Number.isFinite(proportion) || proportion <= 0) {
    throw new Error(
      `${incompatibilityMaxProportionParameter} must be a positive number, not "${proportionValue}".`,
    );
  }
  // toPrecision drops float noise, e.g. 1.1 * 10 = 11.000000000000002.
  const slots = Math.ceil(Number((proportion * places).toPrecision(12)));

  return {
    code_type: COMPLETION_CODE_TYPE.SCREENED_OUT,
    actions: [
      {
        action: COMPLETION_CODE_ACTION.FIXED_SCREEN_OUT_PAYMENT,
        fixed_screen_out_reward: screenOutReward,
        slots,
      },
    ],
  };
};

const resolveStudyIds = (projectStudies, value, parameter) => {
  const names = value
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  if (!names.length) {
    throw new Error(`Enter a previous Prolific study name in ${parameter}.`);
  }
  const ids = names.map((name) => {
    const target = name.toLowerCase();
    const internalMatches = projectStudies.filter(
      (study) =>
        study.id && study.internal_name?.trim().toLowerCase() === target,
    );
    const matches = internalMatches.length
      ? internalMatches
      : projectStudies.filter(
          (study) => study.id && study.name?.trim().toLowerCase() === target,
        );
    if (!matches.length) {
      throw new Error(
        `${parameter} could not find the previous study "${name}". Check its Prolific internal name and confirm it is in the project specified by _prolific1ProjectID.`,
      );
    }
    if (matches.length > 1) {
      throw new Error(
        `${parameter} matched multiple studies named "${name}". Give the study you want a unique internal name in Prolific and use that name in your spreadsheet.`,
      );
    }
    return matches[0].id;
  });
  return [...new Set(ids)];
};

const requireNamedId = (items, name, parameter, kind) => {
  if (!name) return null;
  const matches = items.filter(
    (item) => item.id && item.name?.trim().toLowerCase() === name.toLowerCase(),
  );
  if (matches.length !== 1) {
    const problem = matches.length ? "matched multiple" : "could not find the";
    throw new Error(
      `${parameter} ${problem} Prolific ${kind} "${name}". Check the name in Prolific.`,
    );
  }
  return matches[0].id;
};

const loadProlificLookup = async (parameter, description, lookup) => {
  try {
    return await lookup();
  } catch (error) {
    throw new Error(
      `${parameter} could not ${description} (${error.message}). Check your Prolific account's access, then retry.`,
    );
  }
};

const getSelectedValues = (field, mapping) => {
  if (!field) return [];
  return field
    .split(",")
    .map((el) => el.trim())
    .filter((el) => el in mapping && "index" in mapping[el])
    .map((el) => String(mapping[el].index));
};

const buildFilters = (
  whiteListParticipants,
  user,
  blockListParticipants,
  excludedStudyIds,
  includedStudyIds,
) => {
  const filters = [];
  const exp = user.currentExperiment;
  if (!exp) return filters;

  const addFilter = (filterId, field, mapping) => {
    const values = getSelectedValues(field, mapping);
    if (values.length > 0) {
      filters.push({ filter_id: filterId, selected_values: values });
    }
  };

  addFilter(
    "first-language",
    exp._prolific4LanguageFirst,
    LANGUAGE_INDEX_PROLIFIC_MAPPING,
  );
  addFilter(
    "fluent-languages",
    exp._prolific4LanguageFluent,
    FLUENT_LANGUAGE_INDEX_PROLIFIC_MAPPING,
  );
  addFilter(
    "primary-language",
    exp._prolific4LanguagePrimary,
    PRIMARY_LANGUAGE_INDEX_PROLIFIC_MAPPING,
  );
  addFilter(
    "phone-operating-system",
    exp._prolific4PhoneOperatingSystem,
    OPERATING_SYSTEM_PROLIFIC_MAPPING,
  );

  // Location: skip "All countries available"
  if (exp._prolific3Location) {
    const locationValues = exp._prolific3Location
      .split(",")
      .map((el) => el.trim())
      .filter(
        (el) =>
          el &&
          el !== "All countries available" &&
          el in LOCATION_INDEX_PROLIFIC_MAPPING,
      )
      .map((el) => String(LOCATION_INDEX_PROLIFIC_MAPPING[el].index));
    if (locationValues.length > 0) {
      filters.push({
        filter_id: "current-country-of-residence",
        selected_values: locationValues,
      });
    }
  }

  addFilter("vision", exp._prolific4Vision, VISION_QUESTION_PROLIFIC_MAPPING);
  addFilter(
    "dyslexia",
    exp._prolific4Dyslexia,
    DYSLEXIA_QUESTION_PROLIFIC_MAPPING,
  );
  addFilter(
    "hearing-difficulties",
    exp._prolific4HearingDifficulties,
    HEARING_QUESTION_PROLIFIC_MAPPING,
  );
  addFilter(
    "experience-with-musical-instruments",
    exp._prolific4MusicalInstrumentExperience,
    MUSIC_EXPERIENCE_PROLIFIC_MAPPING,
  );
  addFilter(
    "language-related-disorders",
    exp._prolific4LanguageRelatedDisorders,
    LANGUAGE_DISORDER_PROLIFIC_MAPPING,
  );
  addFilter(
    "cochlear-implant",
    exp._prolific4CochlearImplant,
    COCHLEAR_PROLIFIC_MAPPING,
  );
  addFilter(
    "simulated-experiences",
    exp._prolific4VRExperiences,
    SIMULATED_EXPERIENCE_PROLIFIC_MAPPING,
  );
  addFilter(
    "vr-headset-ownership",
    exp._prolific4VRHeadsetOwnership,
    VR_HEADSET_USAGE_PROLIFIC_MAPPING,
  );
  addFilter(
    "vr-headset-frequency",
    exp._prolific4VRHeadsetFrequency,
    VR_HEADSET_FREQUENCY_PROLIFIC_MAPPING,
  );
  addFilter(
    "corrected-vision",
    exp._prolific4VisionCorrection,
    VISION_CORRECTION_PROLIFIC_MAPPING,
  );

  // Approval rate (range filter: "min,max" e.g. "15,85")
  if (exp._prolific3ApprovalRate) {
    const parts = exp._prolific3ApprovalRate.split(",").map((s) => s.trim());
    if (parts.length === 2) {
      const lower = parseInt(parts[0]);
      const upper = parseInt(parts[1]);
      if (!isNaN(lower) && !isNaN(upper)) {
        filters.push({
          filter_id: "approval_rate",
          selected_range: { lower, upper },
        });
      }
    }
  }

  if (excludedStudyIds.length > 0) {
    filters.push({
      filter_id: "previous_studies_blocklist",
      selected_values: excludedStudyIds,
    });
  }
  if (includedStudyIds.length > 0) {
    filters.push({
      filter_id: "previous_studies_allowlist",
      selected_values: includedStudyIds,
    });
  }

  if (whiteListParticipants.length > 0) {
    filters.push({
      filter_id: "custom_allowlist",
      selected_values: whiteListParticipants,
    });
  }
  if (blockListParticipants.length > 0) {
    filters.push({
      filter_id: "custom_blocklist",
      selected_values: blockListParticipants,
    });
  }

  return filters;
};
const selectedLocation = {
  "All countries available": "all",
  USA: "usa",
  UK: "uk",
};

const findProlificLocationAttributes = (field) => {
  const result = [];
  if (!field) {
    return result;
  }
  const locations = field?.split(",") ?? [];
  locations.forEach((element) => {
    element = element?.trim();
    if (
      element in selectedLocation &&
      result.indexOf(selectedLocation[element]) === -1
    ) {
      result.push(selectedLocation[element]);
    } else {
      if (result.indexOf("more") === -1) {
        result.push("more");
      }
    }
  });

  return result;
};

export const prolificCreateDraft = async (
  prolificConfigInput,
  internalName,
  completionCode,
  incompatibleCompletionCode,
  abortedCompletionCode,
  token,
  isCurrentContext = () => true,
  beforeDraftWrite,
) => {
  // Accept the former User-shaped argument temporarily for callers outside this
  // package. Running passes the selected study's immutable config directly.
  const prolificConfig =
    prolificConfigInput?.currentExperiment ?? prolificConfigInput ?? {};
  // const prolificStudyDraftApiUrl = "https://api.prolific.com/api/v1/studies/";
  const project = prolificConfig.prolificWorkspaceProjectId;
  const prolificStudyDraftApiUrl =
    "/.netlify/functions/prolific/studies/" +
    (beforeDraftWrite ? `?project_id=${encodeURIComponent(project)}` : "");
  const hours =
    parseFloat(prolificConfig._participantDurationMinutes / 60) || 0;
  const pay = parseFloat(prolificConfig._online2Pay) || 0;
  const payPerHour = parseFloat(prolificConfig._online2PayPerHour) || 0;
  const reward = parseInt(
    parseFloat((pay + payPerHour * hours).toFixed(2) * 100),
  );
  const totalAvailablePlaces = isNaN(
    parseInt(prolificConfig._participantsHowMany),
  )
    ? 1
    : parseInt(prolificConfig._participantsHowMany);
  const incompatibleCodeSettings = incompatibleCompletionCodeSettings(
    prolificConfig,
    reward,
    totalAvailablePlaces,
  );
  const completionPathMapping = {
    manuallyReview: COMPLETION_CODE_ACTION.MANUALLY_REVIEW,
    approveAndPay: COMPLETION_CODE_ACTION.AUTOMATICALLY_APPROVE,
    requestAReturn: COMPLETION_CODE_ACTION.REQUEST_RETURN,
  };
  const completionPath = prolificConfig._prolific2CompletionPath;
  const completionCodeAction =
    completionPathMapping[completionPath] ||
    COMPLETION_CODE_ACTION.AUTOMATICALLY_APPROVE;

  const abortedPathMapping = {
    requestAReturn: COMPLETION_CODE_ACTION.REQUEST_RETURN,
    approveAndPay: COMPLETION_CODE_ACTION.AUTOMATICALLY_APPROVE,
    manuallyReview: COMPLETION_CODE_ACTION.MANUALLY_REVIEW,
  };
  const abortedPath = prolificConfig._prolific2Aborted;
  const abortedCodeAction =
    abortedPathMapping[abortedPath] || COMPLETION_CODE_ACTION.REQUEST_RETURN;
  const allowList = prolificConfig._prolific3CustomAllowList;
  const whiteListParticipants = allowList
    ? allowList.split(",").map((item) => item.trim())
    : [];

  const blockList = prolificConfig._prolific3CustomBlockList;
  const blockListParticipants = blockList
    ? [...new Set(blockList.split(",").map((item) => item.trim()))]
    : [];

  const settingsSnapshot = JSON.stringify(prolificConfig);
  const assertCurrent = () => {
    if (
      (typeof isCurrentContext === "function" && !isCurrentContext()) ||
      JSON.stringify(prolificConfig) !== settingsSnapshot
    )
      throw new Error(
        "Prolific study settings changed. Retry with the selected study.",
      );
  };
  const previousStudySettings = [
    previousStudyIncludeParameter,
    previousStudyExcludeParameter,
    completedStudiesParameter,
  ].map((parameter) => ({
    parameter,
    value: (
      prolificConfig[parameter] ??
      (parameter === completedStudiesParameter
        ? prolificConfig[legacyCompletedStudiesParameter]
        : undefined)
    )?.trim(),
  }));
  const configuredStudySettings = previousStudySettings.filter(
    ({ value }) => value,
  );
  const studyParameters = configuredStudySettings
    .map(({ parameter }) => parameter)
    .join(", ");
  const screenerSetName = prolificConfig[screenerSetParameter]?.trim();
  const projectId = prolificConfig.prolificWorkspaceProjectId;
  const metadataQuery = projectId
    ? `?project_id=${encodeURIComponent(projectId)}`
    : "";
  if (studyParameters && screenerSetName) {
    throw new Error(
      `${studyParameters} cannot be used together with ${screenerSetParameter}. Clear ${screenerSetParameter} to use the previous-study settings in your spreadsheet.`,
    );
  }
  if (studyParameters && !projectId) {
    throw new Error(
      `Enter the Prolific project ID in _prolific1ProjectID to use ${studyParameters}.`,
    );
  }

  const participantGroupName = prolificConfig[completionGroupParameter]?.trim();
  const abortedParticipantGroupName =
    prolificConfig[abortedGroupParameter]?.trim();
  const [projectStudies, filterSets] = await Promise.all([
    studyParameters
      ? loadProlificLookup(
          studyParameters,
          "list the studies in the selected Prolific project",
          () =>
            fetchProlificResults(
              token,
              `/.netlify/functions/prolific/projects/${projectId}/studies/`,
            ),
        )
      : [],
    screenerSetName
      ? loadProlificLookup(
          screenerSetParameter,
          "list Prolific screener sets",
          () =>
            fetchProlificResults(
              token,
              `/.netlify/functions/prolific/filter-sets/${metadataQuery}`,
            ),
        )
      : [],
  ]);

  const studyIds = Object.fromEntries(
    configuredStudySettings.map(({ parameter, value }) => [
      parameter,
      resolveStudyIds(projectStudies, value, parameter),
    ]),
  );
  const completedStudyIds = studyIds[completedStudiesParameter] ?? [];
  if (completedStudyIds.length) {
    const cutoffMs =
      (parseFloat(prolificConfig._prolific3AllowAfterHours) || 0) *
      60 *
      60 *
      1000;
    const now = Date.now();
    const eligibleParticipants = new Set();
    for (const studyId of completedStudyIds) {
      const submissions = await loadProlificLookup(
        completedStudiesParameter,
        `list submissions for Prolific study "${studyId}"`,
        () =>
          fetchProlificResults(
            token,
            `/.netlify/functions/prolific/studies/${studyId}/submissions/`,
          ),
      );
      for (const submission of submissions) {
        if (submission.status !== prolificStudySubmissionStatus.APPROVED)
          continue;
        const completedAt = Date.parse(submission.completed_at);
        if (
          !submission.participant_id ||
          (cutoffMs && !Number.isFinite(completedAt))
        ) {
          throw new Error(
            `${completedStudiesParameter} received incomplete approved submission data for Prolific study "${studyId}".`,
          );
        }
        if (!cutoffMs || now - completedAt >= cutoffMs) {
          eligibleParticipants.add(submission.participant_id);
        }
      }
    }
    if (!eligibleParticipants.size) {
      throw new Error(
        `${completedStudiesParameter} found no approved participants who meet _prolific3AllowAfterHours in the specified studies.`,
      );
    }
    for (const participantId of eligibleParticipants) {
      if (!whiteListParticipants.includes(participantId)) {
        whiteListParticipants.push(participantId);
      }
    }
  }

  const needsParticipantGroups =
    !!participantGroupName || !!abortedParticipantGroupName;

  let groupResolution = getProlificGroupResolution(prolificConfig, token);
  if (needsParticipantGroups && !groupResolution) {
    if (prolificConfig.prolificWorkspaceProjectId) {
      const access = await checkProlificGroupAccess(
        token,
        prolificConfig.prolificWorkspaceProjectId,
      );
      assertCurrent();
      if (access.status !== "member") {
        throw new Error(
          access.status === "invalid_token"
            ? "Update your Prolific API token and retry."
            : "Prolific project access must be confirmed before creating this study. Recheck access and retry.",
        );
      }
    }
    try {
      groupResolution = await resolveProlificParticipantGroups(
        token,
        projectId,
        participantGroupName,
        abortedParticipantGroupName,
      );
    } catch (error) {
      if (error.category === "not_found" && Array.isArray(error.parameters)) {
        const settings = error.parameters
          .map((parameter) => `${parameter}: "${prolificConfig[parameter]}"`)
          .join(", ");
        throw Object.assign(new Error(`${settings}. ${error.message}`), {
          category: error.category,
          parameters: error.parameters,
        });
      }
      throw error;
    }
    assertCurrent();
    setProlificGroupResolution(prolificConfig, token, groupResolution);
  }
  assertCurrent();
  const filterSetId = requireNamedId(
    filterSets,
    screenerSetName,
    screenerSetParameter,
    "screener set",
  );
  const participantGroupId = groupResolution?.completionId;
  if (participantGroupName && !participantGroupId)
    throw new Error(
      "The configured completion participant group could not be verified.",
    );

  const completedActions = [
    {
      action: completionCodeAction,
    },
  ];

  if (participantGroupId) {
    completedActions.push({
      action: COMPLETION_CODE_ACTION.ADD_TO_PARTICIPANT_GROUP,
      participant_group: participantGroupId,
    });
  }

  const abortedParticipantGroupId = groupResolution?.abortedId;
  if (abortedParticipantGroupName && !abortedParticipantGroupId)
    throw new Error(
      "The configured aborted participant group could not be verified.",
    );

  const abortedActions = [
    abortedCodeAction === COMPLETION_CODE_ACTION.REQUEST_RETURN
      ? {
          action: abortedCodeAction,
          return_reason: "Study aborted",
        }
      : {
          action: abortedCodeAction,
        },
  ];

  if (abortedParticipantGroupId) {
    abortedActions.push({
      action: COMPLETION_CODE_ACTION.ADD_TO_PARTICIPANT_GROUP,
      participant_group: abortedParticipantGroupId,
    });
  }

  const distribution = prolificConfig._prolific3StudyDistribution;
  const representativeCountry =
    distribution === "Representative sample UK"
      ? "UK"
      : distribution === "Representative sample US"
      ? "USA"
      : undefined;
  const location = prolificConfig._prolific3Location?.trim();
  const explicitLocation = location && location !== "All countries available";
  if (distribution === "Representative sample") {
    throw new Error(
      '_prolific3StudyDistribution "Representative sample" is retired. Select "Representative sample UK" or "Representative sample US".',
    );
  }
  if (
    representativeCountry &&
    explicitLocation &&
    location !== representativeCountry
  ) {
    throw new Error(
      `_prolific3StudyDistribution is "${distribution}", but _prolific3Location is "${location}". Enter "${representativeCountry}", leave the location blank, or use "All countries available". To sample another country, change _prolific3StudyDistribution.`,
    );
  }
  if (distribution === "Balanced sample" && filterSetId) {
    throw new Error(
      '_prolific3StudyDistribution "Balanced sample" cannot be combined with _prolific2ScreenerSet: inline quotas cannot accompany filter_set_id. Clear the screener set or select "Standard sample".',
    );
  }

  const payload = {
    name:
      prolificConfig.titleOfStudy && prolificConfig.titleOfStudy !== ""
        ? prolificConfig.titleOfStudy
        : getGlossary()["_online1Title"].default,
    internal_name:
      prolificConfig._online1InternalName &&
      prolificConfig._online1InternalName !== ""
        ? prolificConfig._online1InternalName
        : internalName,
    description:
      prolificConfig.descriptionOfStudy &&
      prolificConfig.descriptionOfStudy !== ""
        ? prolificConfig.descriptionOfStudy
        : getGlossary()["_online2Description"].default,
    external_study_url: prolificConfig.experimentUrl,
    prolific_id_option: "url_parameters",
    completion_option: "url",
    completion_codes: [
      {
        code: completionCode,
        code_type: COMPLETION_CODE_TYPE.COMPLETED,
        actions: completedActions,
      },
      {
        code: incompatibleCompletionCode,
        ...incompatibleCodeSettings,
      },
      {
        code: abortedCompletionCode,
        code_type: COMPLETION_CODE_TYPE.ABORTED,
        actions: abortedActions,
      },
    ],
    total_available_places: totalAvailablePlaces,
    estimated_completion_time: isNaN(
      parseInt(prolificConfig._participantDurationMinutes),
    )
      ? 1
      : parseInt(prolificConfig._participantDurationMinutes),
    reward: reward ?? 0,
    device_compatibility:
      prolificConfig._prolific2DeviceKind
        ?.split(",")
        .map((el) => el.trim())
        .filter((element) => element !== "") ?? [],
    peripheral_requirements:
      prolificConfig._prolific2RequiredServices
        ?.split(",")
        .map((element) => element.trim())
        .filter((element) => element !== "") ?? [],
    filters: filterSetId
      ? []
      : buildFilters(
          whiteListParticipants,
          { currentExperiment: prolificConfig },
          blockListParticipants,
          studyIds[previousStudyExcludeParameter] ?? [],
          studyIds[previousStudyIncludeParameter] ?? [],
        ),
    ...(filterSetId ? { filter_set_id: filterSetId } : {}),
    project: prolificConfig.prolificWorkspaceProjectId ?? undefined,
    ...(!representativeCountry || explicitLocation
      ? {
          selected_location: findProlificLocationAttributes(
            prolificConfig._prolific3Location,
          ),
        }
      : {}),
    ...(representativeCountry
      ? {
          study_type:
            representativeCountry === "UK" ? "UK_REP_SAMPLE" : "US_REP_SAMPLE",
        }
      : {}),
    ...(prolificConfig._prolific2StudyLabel &&
    prolificConfig._prolific2StudyLabel.trim() !== ""
      ? {
          study_labels: prolificConfig._prolific2StudyLabel
            .split(",")
            .map((s) => s.trim().toLowerCase().replace(/\s+/g, "_"))
            .filter(Boolean),
        }
      : {}),
  };

  if (distribution === "Balanced sample") {
    payload.study_type = "QUOTA";
    payload.filters.push({
      filter_id: "sex",
      selected_values: ["0", "1"],
      weightings: { 0: 1, 1: 1 },
    });
  }

  assertCurrent();
  beforeDraftWrite?.();
  let response;
  try {
    response = await fetch(prolificStudyDraftApiUrl, {
      method: "POST",
      body: JSON.stringify(payload),
      headers: {
        "Content-Type": "application/json",
        authorization: `Token ${token}`,
      },
    });
  } catch (error) {
    throw new Error(
      `Could not contact Prolific to create the study: ${
        error.message || String(error)
      }. Check your connection and your Prolific project before retrying; a draft may have been created even though its response was not received.`,
    );
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error(
      `The Prolific study creation service returned an unreadable response (HTTP ${response.status}). Check your Prolific project before retrying; EasyEyes could not confirm whether a draft was created.`,
    );
  }

  if (response.status >= 500 && response.status <= 599) {
    throw new Error(
      `EasyEyes could not confirm whether Prolific created the draft (HTTP ${response.status}). Check your Prolific project before retrying.`,
    );
  }

  // Also recognize errors wrapped in HTTP 200 by older deployed proxies.
  if (
    response.ok === false ||
    result?.error ||
    result?.status !== "UNPUBLISHED" ||
    !result?.id
  ) {
    // When the account cannot use the project, the message names the account.
    const account = isProjectAccessError(
      result,
      response.status,
      payload.project,
    )
      ? await getProlificAccount(token)
      : null;
    throw Object.assign(
      prolificStudyCreationError(
        result,
        response.status,
        payload.project,
        typeof account?.email === "string" ? account.email : undefined,
      ),
      { draftRejected: response.status >= 400 && response.status < 500 },
    );
  }

  return result;
};

const fetchProlificStudy = async (token, prolificStudyId, signal) => {
  // const prolificFetchStudiesUrl = `https://api.prolific.com/api/v1/studies/${encodeURIComponent(prolificStudyId)}/`;
  const prolificFetchStudiesUrl = `/.netlify/functions/prolific/studies/${encodeURIComponent(
    prolificStudyId,
  )}/`;

  return token
    ? await fetch(prolificFetchStudiesUrl, {
        method: "GET",
        signal,
        headers: {
          "Content-Type": "application/json",
          authorization: `Token ${token}`,
        },
      })
        .then((response) => {
          return response.ok === false ? null : response.json();
        })
        .catch((error) => {
          captureError(error, "Prolific Fetch Study", {
            endpoint: `studies/${prolificStudyId}`,
          });
          return "";
        })
    : "";
};

export const getScopedProlificStudy = async (
  token,
  studyId,
  projectId,
  signal,
) => {
  const study = await fetchProlificStudy(token, studyId, signal);
  if (study?.id !== studyId || study.project !== projectId)
    throw new Error(
      "The saved Prolific study could not be verified in the selected project.",
    );
  return study;
};

export const getProlificStudySubmissions = async (
  token,
  prolificStudyId,
  scopedStudy,
) => {
  if (!token || !prolificStudyId) return "";
  const study =
    scopedStudy ?? (await fetchProlificStudy(token, prolificStudyId));
  if (typeof study?.status !== "string") return "";

  const status =
    study.status.charAt(0).toUpperCase() + study.status.slice(1).toLowerCase();
  try {
    const submissions = await fetchProlificResults(
      token,
      `/.netlify/functions/prolific/studies/${prolificStudyId}/submissions/`,
    );
    const numberOfSubmissions = submissions.filter(
      (submission) =>
        submission.status === prolificStudySubmissionStatus.ACTIVE ||
        submission.status ===
          prolificStudySubmissionStatus["AWAITING REVIEW"] ||
        submission.status === prolificStudySubmissionStatus.APPROVED,
    ).length;
    return `${status}. ${numberOfSubmissions}/${study.total_available_places} in progress`;
  } catch (error) {
    captureError(error, "Prolific Fetch Submissions", {
      endpoint: `studies/${prolificStudyId}/submissions`,
    });
    return `${status}. Submission progress unavailable`;
  }
};

export const downloadDemographicData = async (
  token,
  prolificStudyId,
  filename,
  zip,
  isCurrent = () => true,
) => {
  // const downloadDataUrl = `https://api.prolific.com/api/v1/studies/${prolificStudyId}/export/`;
  const downloadDataUrl = `/.netlify/functions/prolific/studies/${prolificStudyId}/export/`;
  const downloadName = filename ?? "experiment";

  await fetch(downloadDataUrl, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      authorization: `Token ${token}`,
    },
  })
    .then((response) => response.text())
    .then((responseData) => {
      let cleanedData = responseData?.trim().replace(/^"(.*)"$/, "$1");
      cleanedData = cleanedData.replace(/\\n/g, "\n");
      cleanedData = cleanedData.replace(/\\r/g, "\r");
      cleanedData = cleanedData.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
      cleanedData = cleanedData.replace(/\r\n$/, "");
      const rows = cleanedData.split("\n");
      const csvArray = rows.map((row) => row.split(","));
      let formattedCSV = csvArray.map((row) => row.join(",")).join("\r\n");
      formattedCSV = formattedCSV.replace(/\r\n$/, "");
      if (isCurrent()) zip.file(`${downloadName}.prolific.csv`, formattedCSV);
    })
    .catch((error) => {
      captureError(error, "Download Demographic Data", {
        endpoint: "demographic-data",
      });
    });
};
