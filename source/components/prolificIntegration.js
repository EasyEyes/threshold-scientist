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
} from "../../threshold/preprocess/prolificMetadata";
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

const fetchProlificFilterSets = async (token) => {
  const url = `/.netlify/functions/prolific/filter-sets/`;

  const response = await fetch(url, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      authorization: `Token ${token}`,
    },
  })
    .then((response) => response.json())
    .catch((error) => {
      captureError(error, "Prolific Fetch Filter Sets", {
        endpoint: `filter-sets/`,
      });
      return { results: [] };
    });

  return response?.results || [];
};

const findFilterSetId = (filterSets, name) => {
  if (!name || name === "") return null;
  const target = name.trim().toLowerCase();
  const set = filterSets.find((fs) => fs.name?.trim().toLowerCase() === target);
  return set?.id || null;
};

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

const fetchProjectStudies = async (token, projectId) => {
  if (!token || !projectId) return [];

  const url = `/.netlify/functions/prolific/projects/${projectId}/studies/`;
  const response = await fetch(url, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      authorization: `Token ${token}`,
    },
  })
    .then((response) => response.json())
    .catch((error) => {
      captureError(error, "Prolific Fetch Project Studies", {
        endpoint: `projects/${projectId}/studies`,
      });
      return { results: [] };
    });

  return response?.results || [];
};

const findStudyIdsByNames = (projectStudies, names) => {
  if (!names || !projectStudies.length) return [];
  return names
    .map((name) => {
      const study = projectStudies.find(
        (s) =>
          s.name?.trim().toLowerCase() === name.trim().toLowerCase() ||
          s.internal_name?.trim().toLowerCase() === name.trim().toLowerCase(),
      );
      return study?.id;
    })
    .filter(Boolean);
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
  projectStudies,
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

  // Previous study exclude/include (resolve study names to IDs)
  if (exp._prolific3ParticipantInPreviousStudyExclude) {
    const names = exp._prolific3ParticipantInPreviousStudyExclude
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const studyIds = findStudyIdsByNames(projectStudies, names);
    if (studyIds.length > 0) {
      filters.push({
        filter_id: "previous_studies_blocklist",
        selected_values: studyIds,
      });
    }
  }
  if (exp._prolific3ParticipantInPreviousStudyInclude) {
    const names = exp._prolific3ParticipantInPreviousStudyInclude
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const studyIds = findStudyIdsByNames(projectStudies, names);
    if (studyIds.length > 0) {
      filters.push({
        filter_id: "previous_studies_allowlist",
        selected_values: studyIds,
      });
    }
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
) => {
  // Accept the former User-shaped argument temporarily for callers outside this
  // package. Running passes the selected study's immutable config directly.
  const prolificConfig =
    prolificConfigInput?.currentExperiment ?? prolificConfigInput ?? {};
  // const prolificStudyDraftApiUrl = "https://api.prolific.com/api/v1/studies/";
  const prolificStudyDraftApiUrl = "/.netlify/functions/prolific/studies/";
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

  // Fetch project studies if needed for name-to-ID resolution or AllowCompletedExperiment
  const needsProjectStudies =
    prolificConfig._prolific3ParticipantInPreviousStudyExclude ||
    prolificConfig._prolific3ParticipantInPreviousStudyInclude ||
    prolificConfig._prolific3AllowCompletedExperiment;
  const projectStudies = needsProjectStudies
    ? await fetchProjectStudies(
        token,
        prolificConfig.prolificWorkspaceProjectId,
      )
    : [];

  // _prolific3AllowCompletedExperiment: add participants from completed studies to the allowlist
  if (prolificConfig._prolific3AllowCompletedExperiment) {
    const allowAfterHours =
      parseFloat(prolificConfig._prolific3AllowAfterHours) || 0;
    const completedStudyNames =
      prolificConfig._prolific3AllowCompletedExperiment
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    const completedStudyIds = findStudyIdsByNames(
      projectStudies,
      completedStudyNames,
    );
    const cutoffMs = allowAfterHours * 60 * 60 * 1000;
    const now = Date.now();

    for (const studyId of completedStudyIds) {
      const submissions = await fetchProlificStudySubmissions(token, studyId);
      if (submissions?.results) {
        submissions.results.forEach((s) => {
          if (s.status === prolificStudySubmissionStatus.APPROVED) {
            const completedAt = s.completed_at
              ? new Date(s.completed_at).getTime()
              : 0;
            if (cutoffMs === 0 || now - completedAt >= cutoffMs) {
              if (!whiteListParticipants.includes(s.participant_id)) {
                whiteListParticipants.push(s.participant_id);
              }
            }
          }
        });
      }
    }
  }

  // _prolific2ScreenerSet: resolve screener set name -> filter_set_id.
  // When set, Prolific ignores the filters array, so we skip building it.
  const screenerSetName = prolificConfig._prolific2ScreenerSet?.trim();
  const participantGroupName =
    prolificConfig._prolific2CompletionPathAddToGroup?.trim();
  const abortedParticipantGroupName =
    prolificConfig._prolific2AbortedAddToGroup?.trim();
  const needsParticipantGroups =
    !!participantGroupName || !!abortedParticipantGroupName;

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
  let groupResolution = getProlificGroupResolution(prolificConfig, token);
  if (needsParticipantGroups && !groupResolution) {
    if (prolificConfig.prolificWorkspaceProjectId) {
      const access = await checkProlificGroupAccess(
        token,
        prolificConfig.prolificWorkspaceProjectId,
      );
      assertCurrent();
      if (!["member", "outside", "disabled"].includes(access.status)) {
        throw new Error(
          access.status === "invalid_token"
            ? "Update your Prolific API token and retry."
            : "Prolific project access must be confirmed before creating this study. Recheck access and retry.",
        );
      }
    }
    groupResolution = await resolveProlificParticipantGroups(
      token,
      prolificConfig.prolificWorkspaceProjectId,
      participantGroupName,
      abortedParticipantGroupName,
    );
    assertCurrent();
    setProlificGroupResolution(prolificConfig, token, groupResolution);
  }
  const filterSets = screenerSetName
    ? await fetchProlificFilterSets(token)
    : [];
  assertCurrent();
  const filterSetId = findFilterSetId(filterSets, screenerSetName);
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
          projectStudies,
        ),
    ...(filterSetId ? { filter_set_id: filterSetId } : {}),
    project: prolificConfig.prolificWorkspaceProjectId ?? undefined,
    selected_location: findProlificLocationAttributes(
      prolificConfig._prolific3Location,
    ),
    ...(prolificConfig._prolific3StudyDistribution &&
    prolificConfig._prolific3StudyDistribution !== "Standard sample"
      ? {
          naivety_distribution_rate:
            prolificConfig._prolific3StudyDistribution === "Balanced sample"
              ? 0.5
              : 0,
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

  assertCurrent();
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
    throw prolificStudyCreationError(
      result,
      response.status,
      payload.project,
      typeof account?.email === "string" ? account.email : undefined,
    );
  }

  return result;
};

const fetchProlificStudy = async (token, prolificStudyId) => {
  // const prolificFetchStudiesUrl = `https://api.prolific.com/api/v1/studies/${prolificStudyId}/`;
  const prolificFetchStudiesUrl = `/.netlify/functions/prolific/studies/${prolificStudyId}/`;

  return token
    ? await fetch(prolificFetchStudiesUrl, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          authorization: `Token ${token}`,
        },
      })
        .then((response) => {
          return response.json();
        })
        .catch((error) => {
          captureError(error, "Prolific Fetch Study", {
            endpoint: `studies/${prolificStudyId}`,
          });
          return "";
        })
    : "";
};

const fetchProlificStudySubmissions = async (token, prolificStudyId) => {
  // const prolificFetchStudiesUrl = `https://api.prolific.com/api/v1/studies/${prolificStudyId}/submissions/`;
  const prolificFetchStudiesUrl = `/.netlify/functions/prolific/studies/${prolificStudyId}/submissions/`;

  return token
    ? await fetch(prolificFetchStudiesUrl, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          authorization: `Token ${token}`,
        },
      })
        .then((response) => {
          return response.json();
        })
        .catch((error) => {
          captureError(error, "Prolific Fetch Submissions", {
            endpoint: `studies/${prolificStudyId}/submissions`,
          });
          return "";
        })
    : "";
};

export const getProlificStudySubmissions = async (token, prolificStudyId) => {
  const study = await fetchProlificStudy(token, prolificStudyId);
  const submissions = await fetchProlificStudySubmissions(
    token,
    prolificStudyId,
  );
  if (!study || !("status" in study)) {
    return "";
  }
  let numberOfSubmissions = 0;
  if (submissions?.results.length > 0) {
    const submissionResults = submissions.results;
    const res = submissionResults.filter(
      (submissionResult) =>
        submissionResult.status === prolificStudySubmissionStatus.ACTIVE ||
        submissionResult.status ===
          prolificStudySubmissionStatus["AWAITING REVIEW"] ||
        submissionResult.status === prolificStudySubmissionStatus.APPROVED,
    );
    numberOfSubmissions = res.length;
  }
  return `${
    study.status.charAt(0).toUpperCase() + study.status.slice(1).toLowerCase()
  }. ${numberOfSubmissions}/${study.total_available_places} in progress`;
};

export const downloadDemographicData = async (
  token,
  prolificStudyId,
  filename,
  zip,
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
      zip.file(`${downloadName}.prolific.csv`, formattedCSV);
    })
    .catch((error) => {
      captureError(error, "Download Demographic Data", {
        endpoint: "demographic-data",
      });
    });
};
