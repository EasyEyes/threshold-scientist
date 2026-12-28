import {
  getProlificStudyId,
  createProlificStudyIdFile,
  generateAndUploadCompletionURL,
} from "./components/prolificPersistence";
import React, { Component } from "react";
import { get, ref } from "firebase/database";
import Swal from "sweetalert2";

import { Question } from "./components";
import { db } from "./components/firebase";
import {
  prolificCreateDraft,
  getScopedProlificStudy,
  downloadDemographicData,
} from "./components/prolificIntegration";
import {
  downloadDataFolder,
  getDataFolderCsvLength,
  getExperimentStatus,
  getPavloviaNeedsCredit,
  runExperiment,
  downloadCommonResources,
  getAllProjects,
} from "../threshold/preprocess/gitlabUtils";
import { getRetryDelayMs } from "../threshold/preprocess/retry";
import {
  endCompileTiming,
  markCompilePhase,
  printCompileTiming,
} from "../threshold/preprocess/compileTiming";
import {
  endCompile,
  optimizationOn,
} from "../threshold/preprocess/compileMode";
import AlertCard from "./components/AlertCard";
import { captureError } from "./sentry";
import { isEmptyRepository } from "./repositoryState";
import { deriveStudyActions } from "./studyActions";
import {
  checkProlificGroupAccess,
  ProlificAccessAction,
} from "./components/ProlificAccessAction";
import { prolificStudyCreationError } from "./components/prolificErrors";

import "./css/Running.scss";
import { Dropdown } from "./components/Dropdown";

const pendingDraftWrites = new Set();

const prolificStudyUrl = (studyId) =>
  `https://app.prolific.com/researcher/workspaces/studies/${encodeURIComponent(
    studyId.trim(),
  )}`;
const PAVLOVIA_STORE_URL = "https://pavlovia.org/store";

// A message as page elements, one per line, with the line that gives an id
// marked so that it shows in a box. The lines are placed as text, never as
// HTML: parts of them come from the spreadsheet and from Prolific.
const messageWithIdLine = (message, idLine) => {
  const lines = document.createElement("div");
  lines.className = "popup-lines";
  for (const line of message.split("\n")) {
    if (!line) continue;
    const element = document.createElement("p");
    element.textContent = line;
    if (line === idLine) element.className = "popup-id-line";
    lines.append(element);
  }
  return lines;
};

export default class Running extends Component {
  constructor(props) {
    super(props);

    this.state = {
      pavloviaIsReady:
        props.viewingPreviousExperiment || props.experimentStatus === "RUNNING",
      completionCode: undefined,
      dataFolderLength: 0,
      latestDateForDataCollection: false,
      useLowercaseProjectName: false,
      // "idle" | "preparing" | "ready"
      prolificStudyState: "idle",
      preparedProlificStudyId: null,
      // Warning objects dismissed via the card x. Keyed by object identity:
      // a new compile replaces the whole warnings array, so stale
      // dismissals never apply to the new warnings.
      dismissedCompileWarnings: [],
      // Pavlovia refused to set this study to RUNNING for lack of credit.
      needsPavloviaCredit: false,
    };

    this._isActivating = false;
    this.prolificContextVersion = 0;
    this.setModeToRun = this.setModeToRun.bind(this);
    this.alertsRef = React.createRef();
  }

  async componentDidMount() {
    this.props.scrollToCurrentStep();
    this.focusDiagnostics?.();
    void this.refreshProlificAccess();

    if (!isEmptyRepository(this.props.activeExperiment)) {
      const dataFolderCounted = getDataFolderCsvLength(
        this.props.user,
        this.props.activeExperiment,
      ).then(([dataFolderLength, latestDateForDataCollection]) =>
        this.setState({ dataFolderLength, latestDateForDataCollection }),
      );
      // The count only feeds the "N CSV file(s)" display, so with the
      // "overlapMetadataCalls" optimization (compileMode.ts) it no longer
      // delays activation; otherwise wait for it first, as before.
      if (optimizationOn("overlapMetadataCalls"))
        dataFolderCounted.catch((error) =>
          captureError(error, "Failed to count data folder", {
            step: "getDataFolderCsvLength",
          }),
        );
      else await dataFolderCounted;
    }

    // get total compile counts
    get(ref(db, "compileCounts/")).then((snapshot) => {
      const compileCounts = snapshot.val();
      // sum all values
      const totalCompileCounts =
        Object.values(compileCounts).reduce((a, b) => a + b, 0) + 1;
      this.props.functions.handleSetCompileCount(totalCompileCounts);
    });
    if (!isEmptyRepository(this.props.activeExperiment)) {
      await this.setModeToRun();
    }
  }

  componentWillUnmount() {
    this.prolificContextVersion++;
    this.prolificLookup?.abort();
    this.props.functions?.clearProlificStudyStatus?.();
  }

  async componentDidUpdate(prevProps) {
    if (
      prevProps.prolificToken !== this.props.prolificToken ||
      prevProps.user !== this.props.user ||
      prevProps.activeExperiment !== this.props.activeExperiment ||
      prevProps.currentProlificConfig !== this.props.currentProlificConfig ||
      prevProps.previousExperimentViewed?.previousProlificConfig !==
        this.props.previousExperimentViewed?.previousProlificConfig
    ) {
      this.prolificContextVersion++;
      this.setState({
        prolificStudyState: "idle",
        preparedProlificStudyId: null,
        completionCode: undefined,
      });
      void this.refreshProlificAccess();
    }
    if (prevProps.compileWarnings !== this.props.compileWarnings)
      this.focusDiagnostics();
    const repositoryIsEmpty = isEmptyRepository(this.props.activeExperiment);
    if (this.props.activeExperiment !== prevProps.activeExperiment) {
      this.setState({
        needsPavloviaCredit: false,
        prolificStudyState: "idle",
        preparedProlificStudyId: null,
        completionCode: undefined,
      });
      let dataFolderLength = 0;
      let latestDateForDataCollection = false;
      if (!repositoryIsEmpty) {
        [dataFolderLength, latestDateForDataCollection] =
          await getDataFolderCsvLength(
            this.props.user,
            this.props.activeExperiment,
          );
      }
      this.setState({ dataFolderLength, latestDateForDataCollection });
    }

    const needSetModeToRun =
      !repositoryIsEmpty &&
      ((this.props.viewingPreviousExperiment &&
        this.props.previousExperimentViewed.previousExperimentStatus ===
          "INACTIVE") ||
        (!this.props.viewingPreviousExperiment &&
          this.props.experimentStatus === "INACTIVE"));
    const activationTargetChanged =
      this.props.activeExperiment?.id !== prevProps.activeExperiment?.id ||
      this.props.viewingPreviousExperiment !==
        prevProps.viewingPreviousExperiment ||
      this.props.experimentStatus !== prevProps.experimentStatus ||
      this.props.previousExperimentViewed?.previousExperimentStatus !==
        prevProps.previousExperimentViewed?.previousExperimentStatus;
    if (needSetModeToRun && activationTargetChanged) {
      await this.setModeToRun();
    } else if (activationTargetChanged && !repositoryIsEmpty) {
      await this.checkPavloviaCredit();
    }
  }

  /** Ask Pavlovia whether this study has a license or credit to run on. */
  async checkPavloviaCredit() {
    const { user, activeExperiment } = this.props;
    if (!activeExperiment?.id) return false;
    try {
      const needsPavloviaCredit = await getPavloviaNeedsCredit(
        user,
        activeExperiment,
      );
      if (this.props.activeExperiment?.id !== activeExperiment.id) return false;
      this.setState({ needsPavloviaCredit });
      return needsPavloviaCredit;
    } catch (error) {
      captureError(error, "Failed to check Pavlovia credit", {
        step: "checkPavloviaCredit",
      });
      return false;
    }
  }

  focusDiagnostics() {
    if (this.props.compileWarnings?.length) this.alertsRef.current?.focus();
  }

  async setModeToRun(e = null) {
    if (isEmptyRepository(this.props.activeExperiment) || this._isActivating) {
      return;
    }
    this._isActivating = true;
    const showActivationProgress = !optimizationOn("singleProgressUi");
    const activationProgressClass = "pavlovia-activation-progress";
    let result;
    try {
      if (showActivationProgress) {
        void Swal.fire({
          title: "Activating ...",
          allowOutsideClick: false,
          allowEscapeKey: false,
          showConfirmButton: false,
          customClass: { popup: activationProgressClass },
        });
        Swal.showLoading();
      }

      const { user, activeExperiment } = this.props;
      getAllProjects(user).then((updatedProjects) => {
        this.props.functions.handleSetProjectList(updatedProjects);
      });
      markCompilePhase("activation-requested");
      if (await this.checkPavloviaCredit()) {
        return;
      }
      result = await runExperiment(
        user,
        activeExperiment,
        user.currentExperiment.experimentUrl,
      );
      if (result?.activationFailure === "insufficient-credits")
        this.setState({ needsPavloviaCredit: true });
      if (result?.newStatus === "RUNNING") {
        markCompilePhase("activation-set-running");
        await this.waitForPavloviaReady();
        markCompilePhase("pavlovia-ready");
        printCompileTiming("compile → upload → Pavlovia ready");
      }
    } catch (error) {
      captureError(error, "Failed to setModeToRun", {
        step: "setModeToRun",
        info: "Experiment Activation",
      });
    } finally {
      if (Swal.getPopup()?.classList.contains(activationProgressClass)) {
        Swal.close();
      }
      endCompileTiming();
      endCompile();
      e?.target.removeAttribute("disabled");
      this._isActivating = false;
    }
  }

  _getPavloviaExperimentUrl() {
    const projectName = this.state.useLowercaseProjectName
      ? this.props.projectName.toLowerCase()
      : this.props.projectName;
    return `https://run.pavlovia.org/${this.props.user.username}/${projectName}`;
  }

  async waitForPavloviaReady(
    maxTries = 60,
    // Give Pavlovia a moment to deploy before the first check. With the
    // "fastActivationPolling" optimization (compileMode.ts) the first check
    // comes after 1 s and the next ones every 0.4 s for the first 15 checks
    // (~7 s in), so a typical 3–5 s deploy is noticed within half a second;
    // after that the retries back off exponentially as before, so a slow
    // deploy is polled at the same pace as before.
    initialDelayMs = optimizationOn("fastActivationPolling") ? 1000 : 5000,
    steadyPolling = optimizationOn("fastActivationPolling")
      ? { everyMs: 400, forTries: 15 }
      : null,
  ) {
    const { newRepo, functions } = this.props;

    if (initialDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, initialDelayMs));
    }
    const retryDelayMs = (tries) =>
      steadyPolling && tries < steadyPolling.forTries
        ? steadyPolling.everyMs
        : getRetryDelayMs(
            steadyPolling ? tries - steadyPolling.forTries : tries,
          );

    const maxConsecutiveNotFound = 5;
    let consecutiveNotFound = 0;
    let attempts = 0;
    for (let tries = 0; tries < maxTries; tries++) {
      attempts++;
      try {
        await this.checkPavloviaReady(true);
        if (newRepo) {
          functions.handleSetExperimentStatus("RUNNING");
        } else {
          functions.handleSetPrevExperimentStatus("RUNNING");
        }
        return;
      } catch (error) {
        if (tries === 0)
          console.warn(
            "[Pavlovia activation] Pavlovia accepted RUNNING, but the study page is not available yet; still checking.",
            error?.message,
          );
        consecutiveNotFound =
          error?.status === 404 ? consecutiveNotFound + 1 : 0;
        if (
          tries === maxTries - 1 ||
          consecutiveNotFound >= maxConsecutiveNotFound
        ) {
          if (consecutiveNotFound > 0) this.showPavloviaUnavailable();
          captureError(error, "Pavlovia Readiness Check", {
            step: "checkPavloviaReady",
            tries,
            maxTries,
          });
          break;
        }
        await new Promise((res) => setTimeout(res, retryDelayMs(tries)));
      }
    }
    throw new Error(
      `Failed to verify Pavlovia is ready, after ${attempts} attempts`,
    );
  }

  showPavloviaUnavailable() {
    Swal.fire({
      title: `Experiment unavailable`,
      text: `Pavlovia makes each experiment unavailable unless you either have an institutional license or you have assigned tokens to that experiment, and the experiment is in the RUNNING state. If this is due to temporary internet outage, you might succeed if you try again.`,
      confirmButtonColor: "#666",
    });
  }

  checkPavloviaReady(silentMode = false) {
    return new Promise((resolve, reject) => {
      fetch(this._getPavloviaExperimentUrl())
        .then((response) => {
          const status = response.status;

          if (status === 403) {
            if (this.state.pavloviaIsReady)
              this.setState({ pavloviaIsReady: false });
            reject(new Error("403 - Forbidden"));
            return;
          }

          if (status === 404) {
            if (this.state.pavloviaIsReady)
              this.setState({
                pavloviaIsReady: false,
                useLowercaseProjectName: true,
              });
            else if (!this.state.useLowercaseProjectName)
              this.setState({ useLowercaseProjectName: true });
            if (!silentMode) this.showPavloviaUnavailable();
            reject(
              Object.assign(new Error("404 - Experiment Unavailable"), {
                status,
              }),
            );
            return;
          }

          if (!response.ok) {
            // Other error status — treat as transient
            if (this.state.pavloviaIsReady)
              this.setState({ pavloviaIsReady: false });
            reject(new Error(`${status} - ${response.statusText}`));
            return;
          }

          // Also check body for soft error pages (Pavlovia may return 200 with error content)
          return response.text().then((data) => {
            if (data.includes("403") || data.includes("404")) {
              if (this.state.pavloviaIsReady)
                this.setState({ pavloviaIsReady: false });
              reject(
                new Error(
                  `Pavlovia returned 200 but body contains error indicator`,
                ),
              );
              return;
            }
            if (!this.state.pavloviaIsReady)
              this.setState({ pavloviaIsReady: true });
            resolve();
          });
        })
        .catch((error) => {
          captureError(error, "Pavlovia Availability Check", {
            step: "isPavloviaAvailable",
          });
          if (this.state.pavloviaIsReady)
            this.setState({ pavloviaIsReady: false });
          reject(error);
        });
    });
  }

  getProlificScope = () => {
    const config = this.getProlificConfig();
    if (config?.prolificValidationUnavailable) return undefined;
    const service =
      config?.participantRecruitmentServiceName ??
      (this.props.viewingPreviousExperiment
        ? this.props.previousExperimentViewed?.previousRecruitmentInformation
            ?.recruitmentServiceName
        : this.props.user?.currentExperiment
            ?.participantRecruitmentServiceName);
    return service === "Prolific"
      ? config?.prolificWorkspaceProjectId
      : undefined;
  };

  refreshProlificAccess = async () => {
    this.prolificLookup?.abort();
    const controller = new AbortController();
    this.prolificLookup = controller;
    this.setState({ prolificAccess: null });
    this.props.functions?.clearProlificStudyStatus?.();

    const { user, activeExperiment, prolificToken, functions } = this.props;
    const projectId = this.getProlificScope();
    if (
      !projectId ||
      !prolificToken ||
      !activeExperiment?.id ||
      isEmptyRepository(activeExperiment)
    )
      return;
    const current = () =>
      !controller.signal.aborted &&
      user === this.props.user &&
      activeExperiment === this.props.activeExperiment &&
      prolificToken === this.props.prolificToken &&
      projectId === this.getProlificScope();
    try {
      const access = await checkProlificGroupAccess(
        prolificToken,
        projectId,
        controller.signal,
      );
      if (!current()) return;
      if (access.status !== "member") {
        this.setState({ prolificAccess: access });
        return;
      }
      const studyId = await getProlificStudyId(user, activeExperiment.id);
      if (!current()) return;
      const study = studyId
        ? await getScopedProlificStudy(
            prolificToken,
            studyId,
            projectId,
            controller.signal,
          )
        : null;
      if (!current()) return;
      this.setState({ prolificAccess: { ...access, studyId } });
      if (studyId)
        await functions?.getProlificStudySubmissionDetails?.(
          user,
          prolificToken,
          activeExperiment.id,
          studyId,
          current,
          study,
        );
    } catch {
      if (current())
        this.setState({ prolificAccess: { status: "unavailable" } });
    }
  };

  goToProlificOnClick = () => {
    const studyId = this.state.prolificAccess?.studyId;
    if (this.state.prolificAccess?.status !== "member") return;
    const link = studyId
      ? `${prolificStudyUrl(studyId)}/submissions`
      : "https://app.prolific.com/researcher/studies/active";
    window.open(link, "_blank")?.focus();
  };

  getProlificConfig = () =>
    this.props.viewingPreviousExperiment
      ? this.props.previousExperimentViewed.previousProlificConfig
      : this.props.currentProlificConfig;

  openProlificStudy = (studyId) =>
    window.open(prolificStudyUrl(studyId), "_blank")?.focus();

  createOrOpenProlificStudy = async () => {
    const { user, activeExperiment, prolificToken, projectName } = this.props;
    const { completionCode } = this.state;
    const prolificConfig = this.getProlificConfig();
    const contextVersion = this.prolificContextVersion;
    const isCurrentStudy = () =>
      this.prolificContextVersion === contextVersion &&
      this.props.activeExperiment?.id === activeExperiment?.id &&
      this.props.prolificToken === prolificToken &&
      this.props.user === user &&
      this.getProlificConfig() === prolificConfig;

    const projectId = this.getProlificScope();
    if (
      !projectId ||
      !prolificToken ||
      this.state.prolificAccess?.status !== "member"
    )
      return;
    const draftKey = `easyeyes:prolific-draft:${user.id ?? user.username}:${
      activeExperiment.id
    }`;
    if (pendingDraftWrites.has(draftKey)) return;
    pendingDraftWrites.add(draftKey);

    let studyWindow;
    let createdStudyId;
    try {
      // Reserve the tab during the click event so popup blockers allow it.
      studyWindow = window.open("about:blank", "_blank");
      this.setState({ prolificStudyState: "preparing" });
      const access = await checkProlificGroupAccess(prolificToken, projectId);
      if (!isCurrentStudy()) return studyWindow?.close();
      if (access.status !== "member") {
        studyWindow?.close();
        this.setState({ prolificStudyState: "idle" });
        void this.refreshProlificAccess();
        return;
      }
      let studyId = await getProlificStudyId(user, activeExperiment.id);
      if (!isCurrentStudy()) return studyWindow?.close();
      if (studyId)
        await getScopedProlificStudy(prolificToken, studyId, projectId);
      if (!studyId) {
        if (!isCurrentStudy()) {
          studyWindow?.close();
          return;
        }
        if (prolificConfig?.prolificSettingsValidated !== true) {
          throw new Error(
            "Prolific study settings unavailable. This study was compiled before EasyEyes started saving Prolific settings. Compile it again before creating a Prolific study.",
          );
        }
        const priorDraft = localStorage.getItem(draftKey);
        if (priorDraft === "pending") {
          studyWindow?.close();
          this.setState({ prolificStudyState: "idle" });
          const decision = await Swal.fire({
            title: "Confirm the outcome of your Prolific draft",
            text: "Check the selected Prolific project. If a draft was created, save its ID in ProlificStudyId.txt in this Pavlovia repository before continuing. If you confirmed that no draft was created, you can allow another attempt.",
            showCancelButton: true,
            confirmButtonText: "I confirmed no draft exists",
          });
          if (isCurrentStudy() && decision.isConfirmed)
            localStorage.removeItem(draftKey);
          return;
        }
        if (priorDraft) {
          await getScopedProlificStudy(prolificToken, priorDraft, projectId);
          if (!isCurrentStudy()) return studyWindow?.close();
          createdStudyId = priorDraft;
          await createProlificStudyIdFile(activeExperiment, user, priorDraft);
          studyId = priorDraft;
        }
      }
      if (!studyId) {
        const hasCompletionCode = !!completionCode;
        const { code, incompatibleCompletionCode, abortedCompletionCode } =
          completionCode ??
          (await generateAndUploadCompletionURL(activeExperiment));
        if (!isCurrentStudy()) {
          studyWindow?.close();
          return;
        }
        if (!hasCompletionCode)
          this.setState({
            completionCode: {
              code,
              incompatibleCompletionCode,
              abortedCompletionCode,
            },
          });

        const result = await prolificCreateDraft(
          prolificConfig,
          `${projectName}`,
          code,
          incompatibleCompletionCode,
          abortedCompletionCode,
          prolificToken,
          isCurrentStudy,
          () => localStorage.setItem(draftKey, "pending"),
        );
        if (result?.status !== "UNPUBLISHED" || !result.id) {
          throw prolificStudyCreationError(
            result,
            undefined,
            prolificConfig.prolificWorkspaceProjectId,
          );
        }

        studyId = result.id;
        createdStudyId = studyId;
        localStorage.setItem(draftKey, studyId);
        const currentUser = this.props.user;
        // Persist after a repository switch, but do not use a replacement
        // Pavlovia account to write the initiating account's repository.
        if (
          currentUser?.id === user.id &&
          currentUser?.username === user.username
        )
          await createProlificStudyIdFile(activeExperiment, user, studyId);
        else return studyWindow?.close();
      }

      localStorage.removeItem(draftKey);
      if (isCurrentStudy()) {
        this.setState({
          prolificStudyState: "ready",
          preparedProlificStudyId: studyId,
          prolificAccess: { ...access, studyId },
        });
        // Show the new draft in the Prolific column at once, without a
        // click on Refresh. Only the displayed status is read; a failure
        // leaves the column as it was.
        void Promise.resolve(
          this.props.functions?.getProlificStudySubmissionDetails?.(
            user,
            prolificToken,
            activeExperiment.id,
            studyId,
            isCurrentStudy,
          ),
        ).catch(() => {});
      }
      if (!isCurrentStudy()) {
        studyWindow?.close();
        return;
      }
      if (studyWindow) {
        studyWindow.location.replace(prolificStudyUrl(studyId));
        studyWindow.focus();
      } else {
        this.openProlificStudy(studyId);
      }
    } catch (err) {
      if (err.draftRejected && localStorage.getItem(draftKey) === "pending")
        localStorage.removeItem(draftKey);
      studyWindow?.close();
      if (!isCurrentStudy()) return;
      this.setState({
        prolificStudyState: createdStudyId ? "ready" : "idle",
        preparedProlificStudyId: createdStudyId || null,
      });
      captureError(err, "Prolific study creation");
      const text = createdStudyId
        ? `Prolific created study ${createdStudyId}, but EasyEyes could not finish preparing it. Check your Prolific project before retrying.\n\n${
            err.message || String(err)
          }`
        : err.message || String(err);
      await Swal.fire({
        title: "Fatal error: Prolific study creation failed",
        // An explanation that gives an id on a line of its own shows that
        // line in a box.
        ...(err.idLine
          ? { html: messageWithIdLine(text, err.idLine) }
          : { text }),
        confirmButtonColor: "#666",
        // The explanation has line breaks, which the popup shows as written.
        customClass: { htmlContainer: "popup-text-lines" },
      });
    } finally {
      pendingDraftWrites.delete(draftKey);
    }
  };

  render() {
    const {
      user,
      prolificToken,
      projectName,
      activeExperiment,
      functions,
      experimentStatus,
      previousExperimentViewed: { previousExperimentStatus },
      viewingPreviousExperiment,
    } = this.props;
    const {
      pavloviaIsReady,
      dataFolderLength,
      latestDateForDataCollection,
      prolificStudyState,
      needsPavloviaCredit,
    } = this.state;
    const repositoryIsEmpty = isEmptyRepository(activeExperiment);
    const isRunning =
      !repositoryIsEmpty &&
      (viewingPreviousExperiment
        ? previousExperimentStatus === "RUNNING"
        : experimentStatus === "RUNNING");
    const showExperimentActions =
      repositoryIsEmpty || (isRunning && pavloviaIsReady);
    const studyActions = deriveStudyActions({
      repositoryIsEmpty,
      isRunning,
      pavloviaIsReady,
      needsPavloviaCredit,
    });
    // "Study ready to run." only repeats what the stages above already say
    // ("Study ready to run online."), so the green banner is left out then.
    // It still shows for everything else: waiting for Pavlovia, not running,
    // missing credits, an empty repository.
    const studyReadyToRun =
      !repositoryIsEmpty &&
      !needsPavloviaCredit &&
      isRunning &&
      pavloviaIsReady;
    const pavloviaDashboardUrl = `https://pavlovia.org/${user.username}/${
      this.state.useLowercaseProjectName
        ? projectName?.toLowerCase()
        : projectName
    }`;
    const creditDisabledButton = studyActions.actionsDisabled
      ? {
          disabled: true,
          "aria-disabled": true,
          title:
            "Needs Pavlovia participant-testing credits. See the green status box.",
        }
      : {};
    const creditDisabledClass = studyActions.actionsDisabled
      ? " button-needs-credit"
      : "";
    const externalLink = (href, text) => (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {text}
      </a>
    );

    const { prolificAccess } = this.state;
    const prolificMember = prolificAccess?.status === "member";
    const canOpenOrCreate =
      prolificAccess?.studyId ||
      this.getProlificConfig()?.prolificSettingsValidated === true;

    // const offerPilotingOption =
    //   this.props.user.currentExperiment.pavloviaOfferPilotingOptionBool;
    const offerPilotingOption = viewingPreviousExperiment
      ? false
      : !this.props.user.currentExperiment.pavloviaPreferRunningModeBool;

    const buttonGoToPavlovia = (displayText = "Go to Pavlovia") => (
      <button
        className={`button-grey button-small`}
        onClick={() => {
          window.open(pavloviaDashboardUrl, "_blank");
        }}
      >
        {displayText}
        <i className="bi bi-box-arrow-up-right" aria-hidden="true"></i>
      </button>
    );

    const buttonSetToRunning = () => (
      <button
        className={`button-grey button-small`}
        onClick={
          isRunning
            ? null
            : async (e) => {
                e.target.setAttribute("disabled", true);
                await this.setModeToRun(e);
              }
        }
      >
        Set to RUNNING mode
      </button>
    );

    return (
      <>
        {!studyReadyToRun && (
          <div className="green-status-banner">
            {repositoryIsEmpty ? (
              "Compilation did not produce any experiment files. Go back to the Compiler page to compile the experiment again."
            ) : needsPavloviaCredit ? (
              <>
                <div>
                  Study compiled successfully, but needs Pavlovia
                  participant-testing credits to run. To run it, choose one of
                  three options:
                </div>
                <ol>
                  <li>
                    <strong>Use an institutional license.</strong> Sign in to
                    the {externalLink(PAVLOVIA_STORE_URL, "Pavlovia Store")}{" "}
                    with an email address from an institution that has a
                    Pavlovia site license, such as easyeyes.app or nyu.edu. Your
                    institution’s license will appear in the store. To request
                    an easyeyes.app email account, contact{" "}
                    {externalLink(
                      "mailto:denis.pelli@nyu.edu",
                      "denis.pelli@nyu.edu",
                    )}
                    .
                  </li>
                  <li>
                    <strong>Buy and assign credits.</strong> Buy credits in the{" "}
                    {externalLink(PAVLOVIA_STORE_URL, "Pavlovia Store")}, then
                    assign them to this study. EasyEyes normally creates a new
                    Pavlovia study each time you compile. To keep using the same
                    study and its assigned credits, set{" "}
                    <strong>_pavloviaNewStudyBool</strong> to FALSE in your
                    study spreadsheet.
                  </li>
                  <li>
                    <strong>Test in Pilot mode.</strong> Open your{" "}
                    {externalLink(pavloviaDashboardUrl, "study dashboard")} in
                    Pavlovia and click Pilot. Pilot mode is free, and lets you
                    test your study without any participant-testing credit.
                  </li>
                </ol>
              </>
            ) : isRunning ? (
              pavloviaIsReady ? (
                "Study ready to run."
              ) : (
                "Local. Study compiled and uploaded. Waiting for Pavlovia's approval to run ... Unless your university has a Pavlovia license, to run your new study, you need to assign tokens to it in Pavlovia."
              )
            ) : viewingPreviousExperiment ? (
              "Study not running. Please go to Pavlovia to set it to RUNNING mode."
            ) : (
              `Local. Upload successful! ${
                offerPilotingOption
                  ? "You can go to Pavlovia and set it to PILOTING or RUNNING mode."
                  : "Setting mode to RUNNING ..."
              }`
            )}
          </div>
        )}
        {/* Which compiled study is shown, and the way to another: a field
            to choose from, with the study's name and date. */}
        <div className="study-picker">
          <Dropdown
            selected={this.props.activeExperiment}
            setSelectedProject={
              this.props.functions.handleSetActivateExperiment
            }
            projectList={this.props.user.projectList}
            newExperimentProjectName={this.props.projectName}
            variant="field"
            user={this.props.user}
            pavloviaIsReady={this.state.pavloviaIsReady}
          />
        </div>
        <div className="link-set">
          <div className="link-set-buttons">
            {/* There is no New button here: "Back to Compiler page", under
                the account lines (StatusLines.js), does what it did. */}
            {studyActions.showRun && (
              <>
                <button
                  className={`button-green button-large-font${creditDisabledClass}`}
                  onClick={() => {
                    window.open(this._getPavloviaExperimentUrl(), "_blank");
                  }}
                  {...creditDisabledButton}
                >
                  <i className="bi bi-play-fill" aria-hidden="true"></i>
                  Run
                </button>
              </>
            )}

            {showExperimentActions && (
              <button
                className="button-large-font button-grey resource-button"
                style={{
                  fontSize: "1rem",
                  color: "#fff",
                }}
                onClick={async () => {
                  await downloadCommonResources(
                    user,
                    activeExperiment.id,
                    activeExperiment.name,
                  );
                }}
              >
                <i className="bi bi-file-earmark-zip" aria-hidden="true"></i>
                Download source
              </button>
            )}

            {isRunning && !pavloviaIsReady && (
              <button
                className="button-grey button-small"
                onClick={async (e) => {
                  e.target.classList.add("button-disabled");
                  e.target.classList.add("button-wait");
                  this.checkPavloviaReady();
                  e.target.classList.remove("button-disabled");
                  e.target.classList.remove("button-wait");
                }}
              >
                <i className="bi bi-arrow-clockwise" aria-hidden="true"></i>
                Refresh experiment status
              </button>
            )}

            {!repositoryIsEmpty && !isRunning && (
              <>
                {buttonGoToPavlovia("Go to Pavlovia to run in PILOTING mode")}
                <button
                  className="button-grey button-small"
                  onClick={async (e) => {
                    e.target.classList.add("button-disabled");
                    e.target.classList.add("button-wait");
                    const result = await getExperimentStatus(
                      user,
                      activeExperiment,
                    );

                    if (result === "RUNNING") {
                      await this.checkPavloviaCredit();
                      functions.handleSetExperimentStatus("RUNNING");
                    } else {
                      await this.setModeToRun();
                    }

                    e.target.classList.remove("button-disabled");
                    e.target.classList.remove("button-wait");
                  }}
                >
                  <i className="bi bi-arrow-clockwise" aria-hidden="true"></i>
                  Refresh experiment status
                </button>
              </>
            )}
          </div>

          <div className="link-set-side-actions">
            {repositoryIsEmpty || isRunning
              ? buttonGoToPavlovia("Go to Pavlovia")
              : buttonSetToRunning()}

            <Question
              title={"Why go to Pavlovia?"}
              text={`
                <p>The "Go to Pavlovia" button takes you to the Pavlovia dashboard for the current repository. If the EasyEyes compiler seems stuck, you might learn something helpful by looking at the Pavlovia dashboard.</p>

                <p>There are four ways to run your Pavlovia experiment:</p>

                <p><strong>1. LICENSED. RUNNING WITH LICENSE.</strong> We recommend having a Pavlovia license. Scientists using EasyEyes with a Pavlovia license hardly ever visit Pavlovia. You already have a Pavlovia license if your university pays for a site license. Otherwise, EasyEyes has a Pavlovia site license that we can add your email to, at no charge:<br/>
                Write to Denis &lt;denis.pelli@nyu.edu&gt; and Sasha &lt;aleksandra.igdalova@gmail.com&gt; with Subject:<br/>
                <strong>"EasyEyes Pavlovia license"</strong><br/>
                Use the same email address for the license as you use to log into Pavlovia.</p>

                <p><strong>2. UNLICENSED. PILOTING.</strong> Without that license, you have two ways to run your experiment. For free, you can go to Pavlovia and run your experiment in PILOTING mode, which is strictly local, not online. For online testing, you need RUNNING mode.</p>

                <p><strong>3. UNLICENSED. RUNNING WITH TOKENS.</strong> Or you can buy tokens from Pavlovia, assign some to this experiment, and run it in RUNNING mode. Pavlovia currently charges 20 pence per participant.</p>

                <p><strong>4. UNLICENSED. RUNNING WITH TOKENS. REUSING OLD REPOSITORY.</strong> Normally, every time you compile, it's a new experiment. Tokens don't transfer automatically to a new experiment, so you have to assign tokens to each new experiment, every time you compile. To minimize this hassle, EasyEyes allows you to set<br/>
                <code>_pavloviaNewStudyBool = FALSE</code><br/>
                In that case, the EasyEyes compiler will reuse the most recent repository for this experiment spreadsheet. Thus any assigned tokens will remain assigned to the current experiment, saving you a trip to Pavlovia. However, all your data from multiple versions of the experiment will all share one repository. Every download of results will download all the data. And you won't be able to go back to an old version.</p>
              `}
            />
          </div>
        </div>

        {studyActions.showCreateProlificStudy &&
          this.getProlificScope() &&
          prolificAccess &&
          prolificAccess.status !== "unavailable" && (
            <>
              <div className="recruit-service">
                <div className="link-set">
                  <div
                    className="link-set-buttons"
                    style={{
                      flexDirection: "row",
                    }}
                  >
                    <ProlificAccessAction
                      access={prolificAccess}
                      token={prolificToken}
                      recheck={this.refreshProlificAccess}
                    >
                      {canOpenOrCreate ? (
                        <button
                          className={`button-green button-large-font${
                            prolificStudyState === "preparing"
                              ? " button-disabled button-wait"
                              : ""
                          }${creditDisabledClass}`}
                          disabled={
                            prolificStudyState === "preparing" ||
                            studyActions.actionsDisabled
                          }
                          onClick={this.createOrOpenProlificStudy}
                          {...creditDisabledButton}
                        >
                          {prolificStudyState === "preparing" && (
                            <>
                              <i
                                className="bi bi-arrow-repeat icon-spin"
                                style={{ color: "inherit" }}
                              ></i>
                              Preparing Prolific study…
                            </>
                          )}
                          {(prolificStudyState === "ready" ||
                            (prolificStudyState === "idle" &&
                              prolificAccess.studyId)) && (
                            <>
                              Open Prolific study
                              <i
                                className="bi bi-box-arrow-up-right"
                                style={{ color: "inherit" }}
                              ></i>
                            </>
                          )}
                          {prolificStudyState === "idle" &&
                            !prolificAccess.studyId && (
                              <>
                                <i
                                  className="bi bi-people-fill"
                                  aria-hidden="true"
                                ></i>
                                Create Prolific study to run online
                              </>
                            )}
                        </button>
                      ) : (
                        <span role="status">
                          Recompile the study to validate its Prolific settings
                          before creating a draft.
                        </span>
                      )}
                    </ProlificAccessAction>
                  </div>
                  {prolificMember && (
                    <div className="link-set-side-actions">
                      <button
                        className="button-grey button-small"
                        onClick={async () => {
                          await this.goToProlificOnClick(
                            user,
                            activeExperiment?.id,
                          );
                        }}
                      >
                        Go to Prolific
                        <i
                          className="bi bi-box-arrow-up-right"
                          aria-hidden="true"
                        ></i>
                      </button>
                      <Question
                        title={"Why go to Prolific?"}
                        text={`Prolific can recruit participants to take your study.
              The EasyEyes "Create Prolific study" button creates a new study in Prolific and fills in as many fields as possible for your experiment, 
              using your experiment URL and values for _onlineXXX parameters specified in your experiment. 
              It also takes you to Prolific, allowing you to publish the study to recruit participants, 
              who Prolific will pay and charge you for. Once the study has begun, 
              you might want to use the "Go to Prolific" button to check your study's progress. 
              You'll soon be able to monitor progress here (with less detail) through a file counter next to the "Download results" button at the bottom of the page.`}
                      />
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

        {showExperimentActions && (
          <>
            <div className="link-set">
              <div className="link-set-buttons">
                <button
                  className="button-grey button-small button-download"
                  onClick={async () => {
                    const context = this.prolificContextVersion;
                    const access = this.state.prolificAccess;
                    const prolificStudyId =
                      access?.status === "member" ? access.studyId : "";
                    await downloadDataFolder(
                      user,
                      activeExperiment,
                      prolificStudyId
                        ? async (name, zip) => {
                            if (
                              context !== this.prolificContextVersion ||
                              this.state.prolificAccess !== access
                            )
                              return;
                            await downloadDemographicData(
                              prolificToken,
                              prolificStudyId,
                              name,
                              zip,
                              () =>
                                context === this.prolificContextVersion &&
                                this.state.prolificAccess === access,
                            );
                          }
                        : undefined,
                    );
                  }}
                >
                  <i className="bi bi-download" aria-hidden="true"></i>
                  Download results
                </button>

                <button
                  className="button-grey button-small button-analyze"
                  onClick={async () => {
                    window.open(" https://easyeyes.shinyapps.io/easyeyes_app/");
                    // if (dataFolderLength == 0) {
                    //   Swal.fire({
                    //     title: `No data found for ${newRepo.name}.`,
                    //     text: `We can't find any data for the experiment. This might due to an error, or the Pavlovia server is down. Please refresh the page or try again later.`,
                    //     confirmButtonColor: "#666",
                    //   });
                    // } else {
                    //   Swal.fire({
                    //     title: `Reading data ...`,
                    //     allowOutsideClick: true,
                    //     allowEscapeKey: true,
                    //     didOpen: async () => {
                    //       Swal.showLoading(null);
                    //       const dataframes = await getExperimentDataFrames(
                    //         this.props.user,
                    //         this.props.newRepo
                    //       );
                    //       displayErrorReportPopup(
                    //         dataframes,
                    //         this.props.newRepo
                    //       );
                    //       Swal.close();
                    //     },
                    //   });
                    // }
                  }}
                >
                  <i className="bi bi-bar-chart-line" aria-hidden="true"></i>
                  Analyze
                </button>

                {/* The number of result files, then when it was counted, on
                    two lines. */}
                <span className="csv-ready">
                  <span className="csv-count">
                    {`${dataFolderLength}`} CSV file(s)
                  </span>
                  {latestDateForDataCollection !== false && (
                    <span className="csv-asof">
                      as of {latestDateForDataCollection}
                    </span>
                  )}
                </span>
              </div>

              <div className="link-set-side-actions">
                <button
                  className="button-grey button-small"
                  onClick={async () => {
                    const {
                      user,
                      activeExperiment,
                      previousExperimentViewed,
                      projectName,
                    } = this.props;
                    const [dataFolderLength, latestDateForDataCollection] =
                      await getDataFolderCsvLength(
                        this.props.user,
                        this.props.activeExperiment,
                      );
                    this.setState({
                      dataFolderLength,
                      latestDateForDataCollection,
                    });
                    await this.refreshProlificAccess();
                    const result = await getExperimentStatus(
                      user,
                      activeExperiment,
                    );
                    await this.checkPavloviaCredit();
                    functions.handleSetExperimentStatus(result);
                  }}
                >
                  <i className="bi bi-arrow-clockwise" aria-hidden="true"></i>
                  Refresh
                </button>

                <Question
                  title={"Refresh button"}
                  text={`Every 10 sec, EasyEyes counts the number of result files ready for download from Pavlovia and checks the status of the Prolific study, if any. Press Refresh to count and check now. Note that the file count can exceed the request for two reasons. Firstly, the (Pavlovia) file count includes local runs and the (Prolific) request does not. Secondly, if an experiment terminates prematurely, the participant might try again, generating several CSV files with the same Prolific ID and unique Pavlovia IDs.`}
                />
              </div>
            </div>
          </>
        )}
        {Array.isArray(this.props.compileWarnings) &&
          this.props.compileWarnings.some(
            (warning) => !this.state.dismissedCompileWarnings.includes(warning),
          ) && (
            <div
              className="alert-list"
              ref={this.alertsRef}
              role="group"
              aria-label="Compiler warnings"
              tabIndex={-1}
            >
              {this.props.compileWarnings.map((warning, index) =>
                this.state.dismissedCompileWarnings.includes(warning) ? null : (
                  <AlertCard
                    key={`compile-warning-${index}`}
                    alert={warning}
                    onClose={() =>
                      this.setState((prevState) => ({
                        dismissedCompileWarnings: [
                          ...prevState.dismissedCompileWarnings,
                          warning,
                        ],
                      }))
                    }
                  />
                ),
              )}
            </div>
          )}
      </>
    );
  }
}
