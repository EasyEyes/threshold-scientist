import { getProlificToken } from "./components/prolificToken";
import {
  getProlificStudyConfig,
  getRecruitmentServiceConfig,
} from "./components/prolificPersistence";
import React, { Component, Suspense } from "react";
import { set, ref, get } from "firebase/database";
import Swal from "sweetalert2";
import { formatLocalDeploymentTime } from "./freshness/formatLocalDeploymentTime";
import { latestPublicationDate } from "./freshness/latestPublicationDate";

import Step from "./Step";
const Glossary = React.lazy(() => import("./Glossary"));
const Media = React.lazy(() => import("./Media"));
// EasyEyes Studio (live table editor), opened from the Studio navbar tab or
// by its URL, /compiler/studio. It reads the glossary registry at import
// time, so the chunk loads only once the glossary is in place, and is only
// downloaded when opened.
const StudioPanel = React.lazy(() =>
  import("./studio/glossary").then(({ ensureGlossaryReady }) =>
    ensureGlossaryReady().then(() => import("./studio/StudioPanel")),
  ),
);

// The Studio's URL is the compiler's path plus "/studio" (/compiler/studio;
// the host serves the compiler page for it — netlify.toml, and the dev
// server's historyApiFallback). The pre-release ?studio=1 flag still opens it
// and is rewritten to the path.
const STUDIO_PATH = /\/studio\/?$/;
const studioInUrl = () =>
  STUDIO_PATH.test(window.location.pathname) ||
  new URLSearchParams(window.location.search).get("studio") === "1";

// import StatusBar from "./StatusBar";
import StatusLines from "./StatusLines";
import NavAccount from "./components/NavAccount";
import { closeMenuListOnChoice } from "./components/menuList";

import { allSteps } from "./components/steps";
import {
  getCompatibilityRequirementsForProject,
  getExperimentStatus,
  getOriginalFileNameForProject,
  getDurationForProject,
  getLanguageInfoForProject,
  copyUser,
  getCommonResourcesNames,
  fetchPhraseFileFromResources,
} from "../threshold/preprocess/gitlabUtils";
import { exportStudyBeforeCompiling } from "../threshold/preprocess/exportBeforeCompile";
import {
  hideFastCompileProgress,
  showFastCompileProgress,
} from "./studio/fastCompileProgress";
import { makePastExperimentsApi } from "./studio/pastExperiments";
import {
  failedResourceCatalog,
  idleResourceCatalog,
  loadingResourceCatalog,
  settledResourceCatalog,
} from "../threshold/preprocess/resourceCatalog";
import {
  handleAuthError,
  isAuthenticationError,
} from "../threshold/preprocess/auth/errorHandler";
import { auth, db } from "./components/firebase";
import {
  getProlificAccount,
  getProlificStudySubmissions,
} from "./components/prolificIntegration";

import {
  clearProlificGroupResolution,
  getProlificGroupResolution,
  setProlificGroupResolution,
} from "./components/prolificMetadata";

import { getCompatibilityRequirements } from "../threshold/components/compatibilityCheck";
import { compatibilityRequirements } from "../threshold/preprocess/global";

import "./css/App.scss";
import { signInAnonymously } from "firebase/auth";
import { getSoundProfileStatement } from "./components/firebase_soundProfile";
import {
  captureCompilerFailure,
  captureError,
  recordCompilerPhase,
  startCompilerOperation,
} from "./sentry";
import { getGlossaryFull } from "../threshold/parameters/glossaryRegistry";
import {
  fetchPhrasesVersion,
  fetchPhrasesByVersion,
} from "./components/phrasesApi";
import { initPhrases } from "../threshold/parameters/phrasesRegistry";
import {
  fetchGlossaryVersion,
  startGlossaryPrefetch,
} from "./components/glossaryApi";
import { fetchGitHubStats } from "./components/githubStatsApi";
import { isEmptyRepository } from "./repositoryState";
import { registerTestFontOpener } from "./components/testFont/openTestFont";
import { setTestFontContext } from "./components/testFont/testFontContext";
import {
  createProlificExperimentUrl,
  createProlificStudyConfig,
} from "./components/prolificStudyConfig";

const createEmptyRecruitmentInformation = () => ({
  recruitmentServiceName: null,
  recruitmentServiceCompletionCode: null,
  recruitmentServiceURL: null,
  recruitmentProlificWorkspace: null,
});

export const normalizeRecruitmentInformation = (recruitmentInformation) => ({
  ...createEmptyRecruitmentInformation(),
  ...(recruitmentInformation ?? {}),
});

export default class App extends Component {
  constructor(props) {
    super(props);

    this.allSteps = allSteps();

    this.state = {
      websiteRepoLastCommitDeploy: null,
      githubStars: null,
      githubLicense: null,
      readingGlossary: false,
      managingMedia: false,
      // Read here (not in componentDidMount) because child components such as
      // Login may rewrite the URL during their own mount, which runs first.
      usingStudio: studioInUrl(),
      // Once opened, the Studio stays mounted (hidden) so switching to the
      // compiler and back — e.g. to compile — keeps the table being edited.
      studioMounted: studioInUrl(),
      phrasesError: false,
      /* -------------------------------------------------------------------------- */
      activeExperiment: "new",
      previousExperimentViewed: {
        originalFileName: null,
        previousExperimentStatus: null,
        previousRecruitmentInformation: createEmptyRecruitmentInformation(),
        previousCompatibilityRequirements: null,
        previousExperimentDuration: null,
        previousExperimentLanguage: null,
        previousExperimentPhrasesColumnName: null,
        previousProlificConfig: null,
      },
      /* -------------------------------------------------------------------------- */
      currentStep: "login", // 'login', 'table', 'upload', 'running', 'deploy', ('download')
      completedSteps: [],
      futureSteps: [...this.allSteps].slice(1),
      // USER
      user: null,
      accessToken: null,
      prolificToken: null,
      currentProlificConfig: null,
      prolificAccount: null,
      resourceCatalog: idleResourceCatalog(),
      filename: null,
      projectName: null,
      newRepo: null,
      experimentStatus: "INACTIVE",
      compatibilityRequirements: compatibilityRequirements.t,
      compatibilityLanguage: "en",
      previousExperimentDuration: null,
      prolificStudyStatus: "",
      totalCompileCounts: 0,
      profileStatement: "Loading ...",
      isCompiledFromArchiveBool: false,
      archivedZip: null,
      compileWarnings: [],
      compileErrorsVisible: false,
    };

    this.functions = {
      handleSetCompatibilityLanguage:
        this.handleSetCompatibilityLanguage.bind(this),
      handleSetCompatibilityRequirements:
        this.handleSetCompatibilityRequirements.bind(this),
      handleSetActivateExperiment: this.handleSetActivateExperiment.bind(this),
      handleReset: this.handleReset.bind(this),
      handleNextStep: this.handleNextStep.bind(this),
      handleReturnToStep: this.handleReturnToStep.bind(this),
      handleUpdateUser: this.handleUpdateUser.bind(this),
      handleLogin: this.handleLogin.bind(this),
      handleRetryResources: this.handleRetryResources.bind(this),
      handleUploadProlificToken: this.handleUploadProlificToken.bind(this),
      handleUpdateProlificToken: this.handleUpdateProlificToken.bind(this),
      handleAddResources: this.handleAddResources.bind(this),
      handleSetFilename: this.handleSetFilename.bind(this),
      handleSetProjectName: this.handleSetProjectName.bind(this),
      handleSetExperiment: this.handleSetExperiment.bind(this),
      handleGetNewRepo: this.handleGetNewRepo.bind(this),
      handleSetExperimentStatus: this.handleSetExperimentStatus.bind(this),
      handleSetPrevExperimentStatus:
        this.handleSetPrevExperimentStatus.bind(this),
      handleArchivedExperimentBool:
        this.handleArchivedExperimentBool.bind(this),
      handleZipArchive: this.handleZipArchive.bind(this),
      handleSetExperimentDuration: this.handleSetExperimentDuration.bind(this),
      clearProlificStudyStatus: () =>
        this.setState({ prolificStudyStatus: "" }),
      getProlificStudySubmissionDetails:
        this.getProlificStudySubmissionDetails.bind(this),
      handleSetProjectList: this.handleSetProjectList.bind(this),
      /* -------------------------------------------------------------------------- */
      handleUpdateCompileCount: this.handleUpdateCompileCount.bind(this),
      handleSetCompileCount: this.handleSetCompileCount.bind(this),
      handleSetCompileWarnings: this.handleSetCompileWarnings.bind(this),
      handleSetCompileErrorsVisible:
        this.handleSetCompileErrorsVisible.bind(this),
      updateLatestPublicationDate: this.updateLatestPublicationDate.bind(this),
      getprofileStatement: this.getprofileStatement.bind(this),
    };

    this.closeGlossary = this.closeGlossary.bind(this);
    this.closeMedia = this.closeMedia.bind(this);
    this.closeStudio = this.closeStudio.bind(this);
    this.compileFromStudio = this.compileFromStudio.bind(this);
    this.previewFromStudio = this.previewFromStudio.bind(this);
    this.downloadSourceFromStudio = this.downloadSourceFromStudio.bind(this);
    this.fetchStudioPhraseFile = this.fetchStudioPhraseFile.bind(this);

    // The mounted Table (compiler step "table"), so the Studio can hand its
    // files to the same drop handler a scientist uses.
    this.tableRef = React.createRef();
    this.resourceRetry = null;
  }

  async componentDidMount() {
    this.initMediaMenu();
    closeMenuListOnChoice();
    this.syncDesign();
    this.initStudio();
    // The Test Font item in the navbar is plain HTML in the page shell, so it
    // reaches the tool through a global rather than through props.
    registerTestFontOpener();
    this.publishTestFontContext();

    startGlossaryPrefetch();
    // Check the latest version first (uncached), then download that specific
    // version (cached immutably in the browser), so an unchanged version is
    // not re-downloaded on subsequent visits.
    fetchPhrasesVersion()
      .then(({ version, publishedAt }) => {
        if (!version) throw new Error("No current phrases version");
        this.updateLatestPublicationDate(publishedAt);
        return fetchPhrasesByVersion(version);
      })
      .then((data) => {
        initPhrases(data);
      })
      .catch((error) => {
        console.error("Failed to load phrases:", error);
        this.setState({ phrasesError: true });
      });

    fetchGlossaryVersion()
      .then(({ publishedAt }) => {
        this.updateLatestPublicationDate(publishedAt);
      })
      .catch((error) => {
        console.warn("Failed to load glossary publication date:", error);
      });

    // get the GitHub footer values (latest commit URL, stars, license) via our
    // cached Netlify proxy instead of calling GitHub directly. Not critical, so
    // it degrades silently.
    fetchGitHubStats()
      .then((stats) => {
        if (!stats || stats.available === false) return;
        this.setState({
          githubStars: stats.stars,
          githubLicense: stats.license,
        });
      })
      .catch((error) => {
        console.warn("Failed to fetch GitHub stats:", error);
      });

    // get the deployed time from Netlify. Not critical, so it runs
    // fire-and-forget (no await) and degrades silently.
    fetch(
      "https://api.netlify.com/api/v1/sites/7ef5bb5a-2b97-4af2-9868-d3e9c7ca2287/",
    )
      .then((websiteNetlifySite) => {
        if (!websiteNetlifySite.ok) return;
        return websiteNetlifySite.json().then((data) => {
          this.updateLatestPublicationDate(data.published_deploy.published_at);
        });
      })
      .catch((error) => {
        // Silently fail - this is not critical for app functionality
        console.warn("Failed to fetch Netlify deployment info:", error);
      });

    // auth anonymous user for firebase
    signInAnonymously(auth)
      .then(() => {
        // get total compile counts
        get(ref(db, "compileCounts/")).then((snapshot) => {
          const compileCounts = snapshot.val();
          // sum all values
          const totalCompileCounts =
            Object.values(compileCounts).reduce((a, b) => a + b, 0) + 1;
          this.setState({ totalCompileCounts });
        });
      })
      .catch((error) => {
        console.log(error);
      });
  }

  /* -------------------------------------------------------------------------- */

  handleSetProjectList(projectList) {
    // Mutate directly to preserve User class prototype (spread operator loses it)
    const updatedUser = this.state.user;
    updatedUser.projectList = Promise.resolve(projectList);
    this.setState({ user: updatedUser });
  }

  async handleSetActivateExperiment(activeExperiment) {
    const selection = (this.studySelection ?? 0) + 1;
    this.studySelection = selection;
    this.setState({ prolificStudyStatus: "" });
    activeExperiment = activeExperiment || "new";
    if (activeExperiment === "REFRESH") {
      this.setState({ activeExperiment: "new" });
      this.handleSetFilename(null);
      this.handleSetProjectName(null);
      this.handleSetCompatibilityRequirements("");
      this.handleSetExperimentDuration(null);
      this.handleSetExperimentStatus("INACTIVE");
      await this.functions.handleReturnToStep("table");
      return;
    }

    let originalFileName = null;
    let previousExperimentStatus = null;
    let previousRecruitmentInformation = createEmptyRecruitmentInformation();
    let previousCompatibilityRequirements = null;
    let previousExperimentDuration = null;
    let previousExperimentLanguage = null;
    let previousExperimentPhrasesColumnName = null;
    let previousProlificConfig = null;
    if (activeExperiment !== "new") {
      // viewing a previous experiment
      const { user } = this.state;
      const repositoryIsEmpty = isEmptyRepository(activeExperiment);
      const retrieval = startCompilerOperation("experiment-retrieval", {
        projectId: activeExperiment.id,
        projectPath: activeExperiment.path_with_namespace,
      });

      await Swal.fire({
        title: "Retrieving study ...",
        allowOutsideClick: false,
        allowEscapeKey: false,
        didOpen: async () => {
          Swal.showLoading(null);
          const retrieveMetadata = async (phase, task) => {
            recordCompilerPhase(retrieval, phase);
            try {
              return await task();
            } catch (error) {
              captureCompilerFailure(
                error,
                retrieval,
                phase,
                {
                  projectId: activeExperiment.id,
                  responseStatus: error?.status,
                  responseStatusText: error?.statusText,
                  endpoint: error?.endpoint,
                  method: error?.method,
                },
                "external-service",
              );
              throw error;
            }
          };
          if (repositoryIsEmpty) {
            recordCompilerPhase(retrieval, "empty-repository-detected");
          } else {
            previousExperimentDuration = await retrieveMetadata(
              "duration-requested",
              () => getDurationForProject(user, activeExperiment.name),
            );
            const languageInfo = await retrieveMetadata(
              "language-requested",
              () => getLanguageInfoForProject(user, activeExperiment.name),
            );
            previousExperimentLanguage = languageInfo.language;
            previousExperimentPhrasesColumnName =
              languageInfo.phrasesColumnName;
            previousCompatibilityRequirements = await retrieveMetadata(
              "compatibility-requested",
              () =>
                getCompatibilityRequirementsForProject(
                  user,
                  activeExperiment.name,
                ),
            );
            originalFileName = await getOriginalFileNameForProject(
              user,
              activeExperiment.name,
              retrieval,
            );
          }
          previousExperimentStatus = await retrieveMetadata(
            "status-requested",
            () =>
              getExperimentStatus(user, {
                id: activeExperiment.id,
              }),
          );
          if (!repositoryIsEmpty) {
            previousRecruitmentInformation = normalizeRecruitmentInformation(
              await retrieveMetadata("recruitment-requested", () =>
                getRecruitmentServiceConfig(activeExperiment.id),
              ),
            );
            previousProlificConfig = await retrieveMetadata(
              "prolific-config-requested",
              () => getProlificStudyConfig(user, activeExperiment.id),
            );
          }
          recordCompilerPhase(retrieval, "completed", {
            originalFilePresent: Boolean(originalFileName),
            repositoryEmpty: repositoryIsEmpty,
          });

          Swal.close();
        },
      });
      if (this.studySelection !== selection) return;
      this.setState({
        activeExperiment: activeExperiment,
        previousExperimentViewed: {
          originalFileName,
          previousExperimentStatus,
          previousRecruitmentInformation,
          previousCompatibilityRequirements: previousCompatibilityRequirements,
          previousExperimentDuration,
          previousExperimentLanguage,
          previousExperimentPhrasesColumnName,
          previousProlificConfig,
        },
        compatibilityLanguage: "en",
      });
    } else {
      await Swal.fire({
        title: "Getting ready ...",
        allowOutsideClick: false,
        allowEscapeKey: false,
        didOpen: () => {
          Swal.showLoading(null);
          this.setState({
            activeExperiment: activeExperiment,
            previousExperimentViewed: {
              originalFileName,
              previousExperimentStatus,
              previousRecruitmentInformation,
              previousCompatibilityRequirements:
                previousCompatibilityRequirements,
              previousExperimentDuration,
              previousExperimentLanguage,
              previousExperimentPhrasesColumnName,
              previousProlificConfig,
            },
            compatibilityLanguage: "en",
          });

          Swal.close();
        },
      });
    }
  }

  /* -------------------------------------------------------------------------- */

  nextStepStatus(targetNextStep = null) {
    if (this.state.futureSteps.length === 0)
      return {
        currentStep: "",
        completedSteps: [...this.state.completedSteps, this.state.currentStep],
        futureSteps: [],
      };

    const nextStep = this.state.futureSteps[0];
    if (targetNextStep && targetNextStep !== nextStep) {
      return {
        currentStep: this.state.currentStep,
        completedSteps: [...this.state.completedSteps],
        futureSteps: [...this.state.futureSteps],
      };
    }

    return {
      currentStep: nextStep,
      completedSteps: [...this.state.completedSteps, this.state.currentStep],
      futureSteps: [...this.state.futureSteps].slice(1),
    };
  }

  /* -------------------------------------------------------------------------- */

  handleReset() {
    this.studySelection = (this.studySelection ?? 0) + 1;
    this.prolificAccountRequest = (this.prolificAccountRequest ?? 0) + 1;
    this.setState({
      currentStep: "login",
      completedSteps: [],
      futureSteps: [...this.allSteps].slice(1),
      user: null,
      accessToken: null,
      resourceCatalog: idleResourceCatalog(),
      projectName: null,
      newRepo: null,
      compatibilityRequirements: "",
      previousExperimentDuration: null,
      prolificStudyStatus: "",
      profileStatement: "Loading ...",
      compileWarnings: [],
    });
  }

  handleNextStep(targetNextStep = null) {
    this.setState({
      ...this.nextStepStatus(targetNextStep),
    });
  }

  async handleReturnToStep(step) {
    if (this.state.currentStep !== step) {
      // Create a fresh User instance and refresh project list
      const currentUser = this.state.user;
      const refreshedUser = copyUser(currentUser);

      // Copy existing user properties
      refreshedUser.username = currentUser.username;
      refreshedUser.name = currentUser.name;
      refreshedUser.id = currentUser.id;
      refreshedUser.avatar_url = currentUser.avatar_url;

      refreshedUser.projectList = currentUser.projectList;
      refreshedUser.initProjectList(true);

      // Reset experiment settings
      refreshedUser.currentExperiment = {
        participantRecruitmentServiceName: "",
        participantRecruitmentServiceUrl: "",
        participantRecruitmentServiceCode: "",
        experimentUrl: "",
        // by default, we streamline the uploading process
        pavloviaOfferPilotingOptionBool: false, // deprecated
        pavloviaPreferRunningModeBool: true,
      };

      this.setState({
        currentStep: step,
        completedSteps: [...this.allSteps].slice(
          0,
          this.allSteps.indexOf(step),
        ),
        futureSteps: [...this.allSteps].slice(this.allSteps.indexOf(step) + 1),
        user: refreshedUser,
        currentProlificConfig: null,
        projectName: null,
        newRepo: null,
        compatibilityRequirements: "",
      });
    }
  }

  componentDidUpdate() {
    this.publishTestFontContext();
    this.syncDesign();
  }

  // The Compiler's own screens and Media are on the site's new design. The
  // Studio and the Glossary are not yet. The page shell marks the page as
  // new-design (class "redesign" on <html>; docs/uni.css explains it), and
  // this takes the mark off while one of those two is showing, so they look
  // exactly as they did.
  syncDesign() {
    const { usingStudio, readingGlossary } = this.state;
    document.documentElement.classList.toggle(
      "redesign",
      !(usingStudio || readingGlossary),
    );
  }

  componentWillUnmount() {
    this.prolificAccountRequest = (this.prolificAccountRequest ?? 0) + 1;
    this.studySelection = (this.studySelection ?? 0) + 1;
    this.cancelResourceRetry();
  }

  cancelResourceRetry() {
    const retry = this.resourceRetry;
    this.resourceRetry = null;
    if (!retry) return;
    // An aborted request must not settle as a failure over its replacement.
    this.resourceLoadGeneration = (this.resourceLoadGeneration ?? 0) + 1;
    retry.controller.abort();
  }

  publishTestFontContext() {
    const { accessToken, resourceCatalog } = this.state;
    setTestFontContext({
      resourceCatalog,
      signedIn: Boolean(accessToken),
    });
  }

  handleUpdateUser(newUser) {
    const oldUser = this.state.user;
    if (
      oldUser?.id !== newUser?.id ||
      oldUser?.username !== newUser?.username
    ) {
      this.prolificAccountRequest = (this.prolificAccountRequest ?? 0) + 1;
      this.studySelection = (this.studySelection ?? 0) + 1;
      this.setState({
        prolificToken: null,
        prolificAccount: undefined,
        prolificStudyStatus: "",
      });
      for (const experiment of [
        oldUser?.currentExperiment,
        newUser?.currentExperiment,
        this.state.currentProlificConfig,
        this.state.previousExperimentViewed?.previousProlificConfig,
      ]) {
        if (experiment) clearProlificGroupResolution(experiment);
      }
    }
    if (this.state.user !== newUser) {
      this.cancelResourceRetry();
    }
    this.setState({
      user: newUser,
    });
  }

  async handleLogin(user, resources, accessToken, prolificToken) {
    this.cancelResourceRetry();
    this.setState({
      user: user,
      accessToken: accessToken,
      prolificToken: prolificToken || null,
      prolificAccount: undefined,
      resourceCatalog: loadingResourceCatalog(),
      ...this.nextStepStatus("table"),
    });

    // Load resources in background and update when ready
    this.handleResourcesLoaded(resources, user);

    const request = (this.prolificAccountRequest ?? 0) + 1;
    this.prolificAccountRequest = request;
    if (!prolificToken) {
      // The resources repository can be created during resource loading.
      await resources.catch(() => undefined);
      if (this.prolificAccountRequest !== request) return;
      prolificToken = await getProlificToken(user).catch(() => null);
      if (this.prolificAccountRequest !== request) return;
      if (!prolificToken) {
        this.setState({ prolificAccount: null });
        return;
      }
      this.setState({ prolificToken });
    }
    await this.loadProlificAccount(prolificToken, request);
  }

  handleRetryResources() {
    const { user } = this.state;
    if (!user) return;
    if (this.resourceRetry) return this.resourceRetry.settled;

    const retry = {
      controller: new AbortController(),
      promise: null,
      settled: null,
    };
    this.resourceRetry = retry;
    this.setState({ resourceCatalog: loadingResourceCatalog() });
    retry.promise = getCommonResourcesNames(user, {
      signal: retry.controller.signal,
    });
    retry.settled = this.handleResourcesLoaded(retry.promise, user);
    retry.settled.finally(() => {
      if (this.resourceRetry === retry) this.resourceRetry = null;
    });
    return retry.settled;
  }

  handleResourcesLoaded(resourcesPromise, user) {
    if (this.resourceRetry && resourcesPromise !== this.resourceRetry.promise)
      this.cancelResourceRetry();
    const loadId = (this.resourceLoadGeneration ?? 0) + 1;
    this.resourceLoadGeneration = loadId;
    const isStale = () =>
      this.state.user !== user || this.resourceLoadGeneration !== loadId;
    return resourcesPromise
      .then((listings) => {
        // Account switches and newer same-account loads both invalidate this.
        if (isStale()) return listings;
        this.setState({
          resourceCatalog: settledResourceCatalog(listings),
        });
        return listings;
      })
      .catch((error) => {
        // Never act on a stale failed load — re-authenticating could clear
        // a newer session, and an old failure could hide a newer success.
        if (isStale()) return;
        if (isAuthenticationError(error)) {
          handleAuthError(error).catch((redirectError) =>
            captureError(redirectError, "Re-authentication failed", {
              type: "resources",
              originalError: String(error),
            }),
          );
          return;
        }
        captureError(error, "Unexpected error loading resources", {
          type: "resources",
        });
        // A whole-catalog failure is settled but unavailable. Waiting compile
        // and UI code must not spin forever or invent empty resource lists.
        this.setState({ resourceCatalog: failedResourceCatalog(error) });
      });
  }

  async handleUploadProlificToken(prolificToken) {
    return this.handleUpdateProlificToken(prolificToken);
  }

  async handleUpdateProlificToken(prolificToken) {
    const request = (this.prolificAccountRequest ?? 0) + 1;
    this.prolificAccountRequest = request;
    for (const experiment of [
      this.state.user?.currentExperiment,
      this.state.currentProlificConfig,
      this.state.previousExperimentViewed?.previousProlificConfig,
    ]) {
      if (experiment) clearProlificGroupResolution(experiment);
    }
    this.setState({
      prolificToken,
      prolificAccount: prolificToken ? undefined : null,
      prolificStudyStatus: "",
    });
    if (prolificToken) await this.loadProlificAccount(prolificToken, request);
  }

  async loadProlificAccount(prolificToken, request) {
    let account;
    try {
      account = await getProlificAccount(prolificToken);
    } catch (error) {
      if (this.prolificAccountRequest === request)
        captureError(error, "Error loading prolific account", {
          type: "prolific",
        });
    }
    if (this.prolificAccountRequest === request)
      this.setState({ prolificAccount: account?.email ? account : null });
  }

  async getProlificStudySubmissionDetails(
    user,
    prolificToken,
    repoId,
    studyId,
    isCurrent,
    study,
  ) {
    if (!isCurrent() || !studyId) return;
    const submissionDetails = await getProlificStudySubmissions(
      prolificToken,
      studyId,
      study,
    );
    if (
      isCurrent() &&
      this.state.user === user &&
      this.state.activeExperiment?.id === repoId &&
      this.state.prolificToken === prolificToken
    )
      this.setState({ prolificStudyStatus: submissionDetails });
  }

  async getprofileStatement() {
    const profileStatement = await getSoundProfileStatement();
    this.setState({ profileStatement: profileStatement });
  }

  handleAddResources(newListings) {
    this.cancelResourceRetry();
    this.setState({
      resourceCatalog: settledResourceCatalog(newListings),
    });
  }

  handleSetCompatibilityLanguage(
    language,
    isViewingPreviousExperiment = false,
  ) {
    const parsed = isViewingPreviousExperiment
      ? compatibilityRequirements.previousParsedInfo
      : compatibilityRequirements.parsedInfo;
    const text = getCompatibilityRequirements(
      null,
      language,
      true,
      null,
      parsed,
    ).compatibilityRequirements[0];
    if (!isViewingPreviousExperiment) {
      compatibilityRequirements.t = text;
      compatibilityRequirements.L = language;
      this.handleSetCompatibilityRequirements(text);
    } else {
      compatibilityRequirements.previousT = text;
      compatibilityRequirements.previousL = language;
      this.setState({
        previousExperimentViewed: {
          ...this.state.previousExperimentViewed,
          previousCompatibilityRequirements: text,
        },
      });
    }
    this.setState({
      compatibilityLanguage: language,
    });
  }
  handleSetCompatibilityRequirements(req) {
    this.setState({
      compatibilityRequirements: req,
    });
  }
  handleSetFilename(filename) {
    this.setState({
      filename: filename,
    });
  }

  handleSetProjectName(projectName) {
    this.setState({
      projectName: projectName,
    });
  }

  handleSetCompileWarnings(warnings) {
    this.setState({
      compileWarnings: Array.isArray(warnings) ? warnings : [],
    });
  }

  handleSetCompileErrorsVisible(visible) {
    this.setState({ compileErrorsVisible: !!visible });
    // Compiler errors are shown by the compiler view. A Studio preview runs
    // the compile while the Studio is still showing; if it fails, bring the
    // compiler view forward so the errors are seen.
    if (visible && this.state.usingStudio) this.closeStudio();
  }

  handleSetExperiment(experiment) {
    // Mutate directly to preserve User class prototype (spread operator loses it)
    const updatedUser = this.state.user;
    const previousExperiment = updatedUser.currentExperiment;
    updatedUser.currentExperiment = {
      ...previousExperiment,
      ...experiment,
    };
    const resolution = getProlificGroupResolution(
      previousExperiment,
      this.state.prolificToken,
    );
    const sameGroupContext =
      previousExperiment.prolificWorkspaceProjectId ===
        updatedUser.currentExperiment.prolificWorkspaceProjectId &&
      [
        "_prolific2CompletionPathAddToGroup",
        "_prolific2AbortedAddToGroup",
      ].every(
        (field) =>
          String(previousExperiment[field] ?? "")
            .trim()
            .toLowerCase() ===
          String(updatedUser.currentExperiment[field] ?? "")
            .trim()
            .toLowerCase(),
      );
    if (resolution && sameGroupContext)
      setProlificGroupResolution(
        updatedUser.currentExperiment,
        this.state.prolificToken,
        resolution,
      );
    this.setState({ user: updatedUser });
  }

  handleGetNewRepo(newRepo, experimentUrl, serviceUrl) {
    this.studySelection = (this.studySelection ?? 0) + 1;
    // end of 'upload'
    // Mutate directly to preserve User class prototype (spread operator loses it)
    const updatedUser = this.state.user;
    const previousExperiment = updatedUser.currentExperiment;
    updatedUser.currentExperiment = {
      ...previousExperiment,
      experimentUrl: serviceUrl,
      participantRecruitmentServiceUrl: serviceUrl,
    };
    const currentProlificConfig = createProlificStudyConfig(
      updatedUser.currentExperiment,
      {
        experimentUrl: createProlificExperimentUrl(experimentUrl),
        prolificValidationUnavailable:
          updatedUser.currentExperiment.prolificValidationUnavailable,
      },
    );
    const resolution = getProlificGroupResolution(
      previousExperiment,
      this.state.prolificToken,
    );
    if (resolution) {
      setProlificGroupResolution(
        updatedUser.currentExperiment,
        this.state.prolificToken,
        resolution,
      );
      setProlificGroupResolution(
        currentProlificConfig,
        this.state.prolificToken,
        resolution,
      );
    }
    this.setState({
      newRepo: newRepo,
      activeExperiment: newRepo,
      experimentStatus: "INACTIVE",
      user: updatedUser,
      currentProlificConfig,
      projectName: newRepo.path,
      ...this.nextStepStatus("running"),
    });
    // Notify other open tabs that the experiment list has changed
    new BroadcastChannel("easyeyes_experiments").postMessage({
      type: "experiments:updated",
    });
  }

  handleSetExperimentStatus(newStatus) {
    this.setState({
      experimentStatus: newStatus,
    });
  }

  handleSetPrevExperimentStatus(newStatus) {
    this.setState({
      previousExperimentViewed: {
        ...this.state.previousExperimentViewed,
        previousExperimentStatus: newStatus,
      },
    });
  }

  updateLatestPublicationDate(publishedAt) {
    this.setState((state) => ({
      websiteRepoLastCommitDeploy: latestPublicationDate(
        state.websiteRepoLastCommitDeploy,
        publishedAt,
      ),
    }));
  }

  handleArchivedExperimentBool(isCompiledFromArchiveBool) {
    this.setState({
      isCompiledFromArchiveBool: isCompiledFromArchiveBool,
    });
  }

  handleZipArchive(archivedZip) {
    this.setState({
      archivedZip: archivedZip,
    });
  }

  handleSetCompileCount(count) {
    const totalCompileCounts = count;
    this.setState({
      totalCompileCounts,
    });
  }

  handleSetExperimentDuration(newDuration) {
    this.setState({
      previousExperimentDuration: newDuration,
    });
  }

  /* -------------------------------------------------------------------------- */

  handleUpdateCompileCount() {
    const compileId = globalThis.crypto.randomUUID();
    const { username } = this.state.user;
    const compileCountKey = username.replaceAll(".", "_");

    set(ref(db, "compiles/" + compileId), {
      id: compileId,
      user: username,
      timestamp: Date.now().toString(),
      timeZone: getTimezoneName(),
    });

    // update compileCounts by 1
    get(ref(db, "compileCounts/" + compileCountKey)).then((snapshot) => {
      if (snapshot.exists()) {
        const count = snapshot.val();
        set(ref(db, "compileCounts/" + compileCountKey), count + 1);
      } else {
        set(ref(db, "compileCounts/" + compileCountKey), 1);
      }
    });
  }

  /* -------------------------------------------------------------------------- */

  closeGlossary() {
    this.setState({
      readingGlossary: false,
    });
  }

  // The Media menu item is a plain link in the navbar, so it still works before
  // the bundle loads. Once React is running we take the click over, to open the
  // panel without paying for a full reload of the compiler.
  initMediaMenu() {
    const mediaLink = document.getElementById("nav-media-link");
    if (mediaLink)
      mediaLink.addEventListener("click", (event) => {
        event.preventDefault();
        this.openMedia();
      });

    const compilerLink = document.querySelector(
      '.navbar-nav a[href="../compiler/"]',
    );
    if (compilerLink)
      compilerLink.addEventListener("click", (event) => {
        if (!this.state.managingMedia && !this.state.usingStudio) return;
        event.preventDefault();
        this.closeMedia();
        this.closeStudio();
      });

    if (new URLSearchParams(window.location.search).get("media") === "1")
      this.openMedia();
  }

  syncMediaMenu(isOpen) {
    const url = new URL(window.location.href);
    if (isOpen) url.searchParams.set("media", "1");
    else url.searchParams.delete("media");
    window.history.replaceState({}, "", url);

    document
      .getElementById("nav-media-link")
      ?.classList.toggle("active", isOpen);
    this.syncCompilerMenu();
  }

  // The Compiler tab is highlighted whenever no panel (Media, Studio) is open.
  syncCompilerMenu() {
    const url = new URL(window.location.href);
    const panelOpen =
      url.searchParams.get("media") === "1" || STUDIO_PATH.test(url.pathname);
    document
      .querySelector('.navbar-nav a[href="../compiler/"]')
      ?.classList.toggle("active", !panelOpen);
  }

  openMedia() {
    this.setState({
      managingMedia: true,
      usingStudio: false,
    });
    this.syncStudioMenu(false);
    this.syncMediaMenu(true);
  }

  closeMedia() {
    this.setState({
      managingMedia: false,
    });
    this.syncMediaMenu(false);
  }

  // EasyEyes Studio: same pattern as Media. The Studio menu item is a plain
  // link (../compiler/studio) so it works from every page; here we take the
  // click over to open the panel without reloading the compiler.
  initStudio() {
    const studioLink = document.getElementById("nav-studio-link");
    if (studioLink)
      studioLink.addEventListener("click", (event) => {
        event.preventDefault();
        this.openStudio();
      });

    // usingStudio was read from the URL in the constructor; re-sync the URL
    // (turning a legacy ?studio=1 into /compiler/studio) and the menu
    // highlight, in case a child (Login) rewrote the URL while mounting.
    if (this.state.usingStudio) this.syncStudioMenu(true);
  }

  syncStudioMenu(isOpen) {
    const url = new URL(window.location.href);
    url.searchParams.delete("studio"); // pre-release flag
    if (isOpen) {
      if (!STUDIO_PATH.test(url.pathname))
        url.pathname = url.pathname.replace(/\/?$/, "/studio");
    } else url.pathname = url.pathname.replace(STUDIO_PATH, "/");
    window.history.replaceState({}, "", url);

    document
      .getElementById("nav-studio-link")
      ?.classList.toggle("active", isOpen);
    // The site shell caps <main> at 960px (uni.css), which suits the
    // step-based compiler but not a spreadsheet grid. Lift the cap only while
    // the Studio is showing.
    document.querySelector("main")?.classList.toggle("ee-studio-wide", isOpen);
    this.syncCompilerMenu();
  }

  openStudio() {
    this.setState({
      usingStudio: true,
      studioMounted: true,
      managingMedia: false,
    });
    this.syncMediaMenu(false);
    this.syncStudioMenu(true);
  }

  closeStudio() {
    this.setState({ usingStudio: false });
    this.syncStudioMenu(false);
  }

  /**
   * Studio → compiler hand-off. The Studio produces the same files a scientist
   * would drop on the compiler (the experiment table plus any resources), and
   * they enter the very same path: Table.onDrop → handleDrop → handleTable →
   * upload → activation. Nothing about compilation differs.
   * Resolves true once the files have been handed over.
   */
  async compileFromStudio(files) {
    if (!this.state.accessToken || !this.state.user) {
      await Swal.fire({
        title: "Sign in to compile",
        text: "Compiling uploads the experiment to your Pavlovia account. Sign in on the Compiler tab, then compile from the Studio.",
        confirmButtonColor: "#666",
      });
      return false;
    }
    // Show the compiler: that is where the progress dialog, any compile
    // errors, and the upload/run steps appear.
    this.closeStudio();
    // A fresh compile, whatever the compiler was showing — the table step, the
    // Run page of an experiment just compiled, or a previous experiment.
    await this.resetCompilerForNewExperiment();
    const table = await this.waitForTable();
    if (!table) {
      await Swal.fire({
        title: "Compiler not ready",
        text: "The compiler view did not open. Please try again.",
        confirmButtonColor: "#666",
      });
      return false;
    }
    // "studio" turns on the Studio-only speed optimizations (compileMode.ts);
    // the compile itself is the same as a drop on this page. One of them,
    // "singleProgressUi", replaces the step dialogs with this progress view,
    // which follows the compile's phases and leaves when it ends.
    showFastCompileProgress({ mode: "compile" });
    try {
      table.compileFiles(files, "studio");
    } catch (error) {
      hideFastCompileProgress();
      throw error;
    }
    return true;
  }

  /**
   * Studio → preview. The same files and the same compile as
   * compileFromStudio, up to and including validation; then, instead of
   * uploading to Pavlovia, the experiment is served from the browser into
   * `placeholder` (a tab the Studio opened on the click). The Studio stays
   * showing; compiler errors, if any, bring the compiler view forward
   * (handleSetCompileErrorsVisible).
   */
  async previewFromStudio(files, placeholder) {
    if (!this.state.accessToken || !this.state.user) {
      placeholder?.close?.();
      await Swal.fire({
        title: "Sign in to preview",
        text: "The preview reads the fonts, forms and other resources your table names from your EasyEyesResources. Sign in on the Compiler tab, then preview from the Studio.",
        confirmButtonColor: "#666",
      });
      return false;
    }
    await this.resetCompilerForNewExperiment();
    const table = await this.waitForTable();
    if (!table) {
      placeholder?.close?.();
      await Swal.fire({
        title: "Compiler not ready",
        text: "The compiler did not initialize. Please try again.",
        confirmButtonColor: "#666",
      });
      return false;
    }
    // The preview's compile shows the same progress view (over the Studio),
    // in its shorter "preview" shape: it ends when the preview tab opens.
    showFastCompileProgress({ mode: "preview" });
    try {
      table.compileFiles(files, "studio", { placeholder });
    } catch (error) {
      hideFastCompileProgress();
      throw error;
    }
    return true;
  }

  /**
   * Studio → Download source. The Studio's files (the table as csv plus the
   * resources uploaded there) go through the compiler's own pre-compile
   * export — the "Select file to download raw source" path — which adds every
   * resource the table names from the scientist's EasyEyesResources, resolves
   * ~tilde values through the phrases file, and saves
   * `<name>.raw.source.zip`. Export problems are reported here (the Studio has
   * no compiler error list). Resolves true when the download was produced.
   */
  async downloadSourceFromStudio(files) {
    if (!this.state.accessToken || !this.state.user) return false;
    const exportErrors = await exportStudyBeforeCompiling(
      this.state.user,
      files,
    );
    if (exportErrors.length === 0) return true;
    const [error] = exportErrors;
    await Swal.fire({
      title: error.name,
      html: `${error.message}${error.hint ? `<br/><br/>${error.hint}` : ""}`,
      confirmButtonColor: "#666",
    });
    return false;
  }

  /**
   * Studio live checks → the phrase file `_languagePhrasesSpreadsheet` names,
   * read from the scientist's EasyEyesResources `phrases/` folder — exactly
   * what the compile does when the file was not dropped this session
   * (Table.handleTable sets easyeyesResources.fetchPhraseFromRepo to the same
   * function). Null when signed out or when the file is not there.
   */
  fetchStudioPhraseFile(name) {
    if (!this.state.accessToken || !this.state.user)
      return Promise.resolve(null);
    return fetchPhraseFileFromResources(this.state.user, name);
  }

  /**
   * Studio → "Open past experiment…": the signed-in scientist's compiled
   * experiments (studio/pastExperiments.ts), listed from the same project
   * list as the Compiler tab's "Select compiled study" and read back from
   * their Pavlovia repositories. Built once per User object so the Studio's
   * prop is stable across renders; null when signed out.
   */
  studioPastExperiments() {
    const { accessToken, user } = this.state;
    if (!accessToken || !user) return null;
    if (this._pastExperimentsUser !== user) {
      this._pastExperimentsUser = user;
      this._pastExperiments = makePastExperimentsApi(user);
    }
    return this._pastExperiments;
  }

  /**
   * Put the compiler in the state it has before a first compile, so the Table
   * step renders and a Studio compile/preview is a fresh compilation. After a
   * classic compile the page shows the Run step of the experiment it just
   * made (activeExperiment = that repo), and returning to the table step
   * alone would leave that "previous experiment" view in place — the same
   * reset the compiler's own "new experiment" action uses handles both.
   */
  async resetCompilerForNewExperiment() {
    if (
      this.state.currentStep !== "table" ||
      this.state.activeExperiment !== "new"
    )
      await this.handleSetActivateExperiment("REFRESH");
  }

  /** The mounted Table, waiting for React to render it if needed. */
  waitForTable(timeoutMs = 3000) {
    return new Promise((resolve) => {
      const startedAt = Date.now();
      const check = () => {
        if (this.tableRef.current) resolve(this.tableRef.current);
        else if (Date.now() - startedAt > timeoutMs) resolve(null);
        else setTimeout(check, 50);
      };
      check();
    });
  }

  render() {
    const {
      websiteRepoLastCommitDeploy,
      githubStars,
      githubLicense,
      readingGlossary,
      managingMedia,
      usingStudio,
      studioMounted,
      phrasesError,
      activeExperiment,
      previousExperimentViewed,
      currentStep,
      completedSteps,
      futureSteps,
      user,
      prolificToken,
      currentProlificConfig,
      prolificAccount,
      resourceCatalog,
      filename,
      projectName,
      newRepo,
      experimentStatus,
      prolificStudyStatus,
      totalCompileCounts,
      accessToken,
      profileStatement,
      isCompiledFromArchiveBool,
      archivedZip,
      compileWarnings,
      compileErrorsVisible,
    } = this.state;

    if (phrasesError)
      return <div>Failed to load phrases. Please refresh the page.</div>;

    const steps = [];

    const viewingPreviousExperiment =
      activeExperiment !== "new" && activeExperiment !== newRepo;

    if (viewingPreviousExperiment)
      steps.push(
        <Step
          key={"prev-running"}
          name={"prev-running"}
          isCurrentStep={true}
          isCompletedStep={false}
          futureSteps={futureSteps}
          functions={this.functions}
          user={user}
          prolificToken={prolificToken}
          currentProlificConfig={currentProlificConfig}
          resourceCatalog={resourceCatalog}
          projectName={activeExperiment.name}
          newRepo={null}
          activeExperiment={activeExperiment}
          experimentStatus={
            experimentStatus ??
            previousExperimentViewed.previousExperimentStatus
          }
          previousExperimentViewed={previousExperimentViewed}
          prolificStudyStatus={prolificStudyStatus}
          isCompiledFromArchiveBool={isCompiledFromArchiveBool}
          archivedZip={archivedZip}
        />,
      );
    else
      steps.push(
        <Step
          key={currentStep}
          name={currentStep}
          isCurrentStep={currentStep === currentStep}
          isCompletedStep={completedSteps.includes(currentStep)}
          futureSteps={futureSteps}
          functions={this.functions}
          user={user}
          prolificToken={prolificToken}
          currentProlificConfig={currentProlificConfig}
          resourceCatalog={resourceCatalog}
          projectName={projectName}
          newRepo={newRepo}
          experimentStatus={experimentStatus}
          prolificStudyStatus={prolificStudyStatus}
          activeExperiment={activeExperiment}
          isCompiledFromArchiveBool={isCompiledFromArchiveBool}
          archivedZip={archivedZip}
          compileWarnings={compileWarnings}
          tableRef={this.tableRef}
        />,
      );

    return (
      <>
        {/* The signed-in account, drawn into the top menu of the page shell. */}
        <NavAccount user={user} />

        {readingGlossary && (
          <Suspense fallback={<></>}>
            <Glossary
              closeGlossary={this.closeGlossary}
              glossaryFull={getGlossaryFull()}
            />
          </Suspense>
        )}

        {managingMedia && (
          <Suspense fallback={<></>}>
            <Media closeMedia={this.closeMedia} user={user} />
          </Suspense>
        )}

        {studioMounted && (
          <div hidden={!usingStudio}>
            <Suspense fallback={<></>}>
              <StudioPanel
                onClose={this.closeStudio}
                onCompile={this.compileFromStudio}
                onPreview={this.previewFromStudio}
                onDownloadSource={this.downloadSourceFromStudio}
                fetchUserPhraseFile={this.fetchStudioPhraseFile}
                resourceCatalog={resourceCatalog}
                user={user}
                onRetryResources={this.functions.handleRetryResources}
                signedIn={Boolean(accessToken)}
                pastExperiments={this.studioPastExperiments()}
              />
            </Suspense>
          </div>
        )}

        {/* Kept mounted while the media or studio panel is open, so returning
            to the compiler does not discard an experiment in progress. */}
        <div hidden={managingMedia || usingStudio}>
          <div id="header">
            <div id="header-title">
              {/* The screen that shows one study (just compiled, or opened
                  from the list) is its own page with its own name, so a
                  scientist can refer to it. */}
              {viewingPreviousExperiment || currentStep === "running" ? (
                <h1>EasyEyes Run</h1>
              ) : (
                <h1>EasyEyes Compiler</h1>
              )}
            </div>
          </div>

          {!accessToken && (
            <div className="description">
              Welcome to EasyEyes, an experiment compiler that helps you
              accurately test vision and hearing online, including crowding,
              acuity, sensitivity, and reading.
            </div>
          )}

          <Suspense>
            <div className="threshold-app">
              <StatusLines
                key={currentStep}
                activeExperiment={activeExperiment}
                previousExperimentViewed={previousExperimentViewed}
                /* -------------------------------------------------------------------------- */
                futureSteps={futureSteps}
                completedSteps={completedSteps}
                functions={this.functions}
                user={user}
                prolificToken={prolificToken}
                prolificAccount={prolificAccount}
                resourceCatalog={resourceCatalog}
                filename={filename}
                projectName={projectName}
                newRepo={newRepo}
                currentStep={currentStep}
                experimentStatus={experimentStatus}
                prolificStudyStatus={prolificStudyStatus}
                profileStatement={profileStatement}
              />
              {/* <StatusBar currentStep={currentStep} /> */}
              {steps}
            </div>
          </Suspense>
        </div>

        {!compileErrorsVisible && websiteRepoLastCommitDeploy && (
          <>
            <div className="copyright-info">
              <div className="info-paragraph">
                <div className="item">
                  {totalCompileCounts} studies compiled since 1 February, 2023.
                  <br />
                  Compiler updated{" "}
                  <span className="compiler-update-date">
                    {formatLocalDeploymentTime(websiteRepoLastCommitDeploy)}
                  </span>
                  .{" "}
                </div>

                <div className="item">
                  <div style={{ marginTop: "5px" }}></div>
                  {githubStars != null && (
                    <a href="https://github.com/EasyEyes/threshold/stargazers">
                      <img
                        alt="GitHub stars"
                        src={`https://img.shields.io/badge/stars-${encodeURIComponent(
                          githubStars,
                        )}-blue?style=flat-square&logo=github&logoColor=white`}
                      />
                    </a>
                  )}{" "}
                  {githubLicense && (
                    <a href="https://github.com/EasyEyes/threshold/blob/main/LICENSE">
                      <img
                        alt="GitHub license"
                        src={`https://img.shields.io/badge/license-${encodeURIComponent(
                          githubLicense,
                        )}-green?style=flat-square`}
                      />
                    </a>
                  )}{" "}
                  <a href="https://app.netlify.com/sites/easyeyes/deploys">
                    <img
                      alt="Netlify Status"
                      src="https://api.netlify.com/api/v1/badges/7ef5bb5a-2b97-4af2-9868-d3e9c7ca2287/deploy-status"
                    />
                  </a>
                </div>

                <div className="item">
                  Copyright © 2020 - {new Date().getFullYear()} New York
                  University.
                  <br />
                  Created by Denis Pelli and the EasyEyes team.
                </div>
              </div>
            </div>
          </>
        )}
      </>
    );
  }
}
function getTimezoneName() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
