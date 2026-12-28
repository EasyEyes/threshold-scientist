// Where a study stands, shown in a gray box under the status lines once a
// file has been chosen: three stages on a track, Spreadsheet, Pavlovia
// repository, Prolific online recruiter, each with its own facts. Every value
// is worked out by StatusLines.js and passed in. Styles:
// css/StatusLines.scss.
//
// The box holds only this three-column table. Device compatibility, the
// study's URL and Sound profiles are shown above it, in StatusLines.js.
import React from "react";

// "RUNNING MODE. Study ready to run online." -> ["RUNNING MODE", "Study ready
// to run online."]. The first part is shown as a small label, the rest as the
// stage's main line. Text without a ". " is all main line.
const splitStatus = (text) => {
  const s = (text ?? "").toString().trim();
  const at = s.indexOf(". ");
  return at === -1 ? ["", s] : [s.slice(0, at), s.slice(at + 2)];
};

// Prolific's own word for the state of a study (the `status` field of its
// API), and how the Prolific stage looks for each. Three colors only:
//   gray   not live yet (a draft, scheduled, or on its way to being live)
//   green  live, with the slow halo, or finished, with a check
//   amber  waiting for the scientist (paused, or submissions to review)
// A word that is not in this list (Prolific may add one) is shown as reached,
// in green, with a gray label.
const PROLIFIC_LOOK = {
  unpublished: "draft",
  scheduled: "draft",
  publishing: "draft",
  active: "live",
  paused: "hold",
  "awaiting review": "hold",
  completed: "done",
};

// A stage's heading row: its node (a check, a dot, or its number), its name,
// and the track that runs on to the next stage and ends in an arrowhead.
const StageHead = ({ name, children }) => (
  <div className="stage-head">
    <span className="stage-node" aria-hidden="true">
      {children}
    </span>
    <p className="stage-kicker">{name}</p>
    <span className="stage-line" aria-hidden="true"></span>
  </div>
);

// A row of the study's small table, as in the spreadsheet: a parameter's name
// in the first column and its value in the second, both in the same plain
// style. Nothing here is a control.
const Fact = ({ label, value, className = "" }) => (
  <div className={`stage-fact${className ? ` ${className}` : ""}`}>
    <dt>{label}</dt>
    <dd>{(value ?? "").toString()}</dd>
  </div>
);

// "28" -> "28 minutes". The unit is always written out. Text that is not a
// number ("unknown") is left as it is.
const withMinutes = (text) => {
  const t = (text ?? "").toString().trim();
  if (/^\d+(\.\d+)?$/.test(t))
    return `${t} ${Number(t) === 1 ? "minute" : "minutes"}`;
  if (t === "less than 1") return "less than 1 minute";
  return t;
};

// The two times of a study, from the text "EasyEyes=28, _online2Minutes=40".
// _online2Minutes is a parameter: the value the spreadsheet itself gives.
// EasyEyes is not: it is our own rough estimate, worked out from the table.
// A study compiled long ago may have only a bare number, which was that
// estimate.
const readTimes = (text) => {
  const times = { estimate: "", online2Minutes: null };
  (text ?? "")
    .toString()
    .split(", ")
    .map((part) => part.trim())
    .filter(Boolean)
    .forEach((part) => {
      const at = part.indexOf("=");
      const name = at === -1 ? "" : part.slice(0, at).trim();
      const amount = (at === -1 ? part : part.slice(at + 1)).trim();
      if (name === "_online2Minutes") times.online2Minutes = amount;
      else times.estimate = amount;
    });
  return times;
};

// A stage's status, as a patch of two lines: what it means for the scientist
// ("Study ready to run online.") and the mode it is in ("RUNNING MODE").
// Green when live or finished, amber when it waits for the scientist, gray
// otherwise. No bold.
const StageStatus = ({ text, mode, look }) => (
  <div className={`stage-status${look ? ` stage-status-${look}` : ""}`}>
    {text && <p className="stage-status-text">{text}</p>}
    {mode && <p className="stage-status-mode">{mode}</p>}
  </div>
);

const StudyStages = ({
  file,
  language,
  phrasesColumnName,
  minutes,
  pavlovia,
  pavloviaRunning,
  repoName,
  prolific,
  prolificName,
}) => {
  const [pavloviaMode, pavloviaText] = splitStatus(pavlovia);
  const [prolificMode, prolificText] = splitStatus(prolific);
  const pavloviaState = !pavlovia ? "todo" : pavloviaRunning ? "live" : "wait";
  // "todo" (no study), "draft", "live", "hold", "done", or "on" (see above).
  const prolificState = !prolific
    ? "todo"
    : PROLIFIC_LOOK[prolificMode.toLowerCase()] || "on";
  const prolificReached = !["todo", "draft"].includes(prolificState);
  const prolificLook =
    prolificState === "live" || prolificState === "done"
      ? "green"
      : prolificState === "hold"
      ? "amber"
      : "";
  const times = readTimes(minutes);

  return (
    <section className="study-stages" aria-label="Study">
      <div className="stages-track">
        <div
          className={`stage stage-done${
            pavloviaState === "live" ? " stage-next-reached" : ""
          }`}
        >
          <StageHead name="Spreadsheet">
            <i className="bi bi-check"></i>
          </StageHead>
          <p className="stage-main">{file}</p>
          {/* The study's parameters, together, as the two columns of the
              spreadsheet they come from. EasyEyes's own rough estimate
              follows them in the same style. */}
          <dl className="stage-facts">
            <Fact label="_language" value={language} />
            {phrasesColumnName && (
              <Fact label="_phrasesColumnName" value={phrasesColumnName} />
            )}
            {times.online2Minutes !== null && (
              <Fact label="_online2Minutes" value={times.online2Minutes} />
            )}
            {times.estimate && (
              <Fact
                className="stage-fact-estimate"
                label="Estimated time EasyEyes"
                value={withMinutes(times.estimate)}
              />
            )}
          </dl>
        </div>

        <div
          className={`stage stage-${pavloviaState}${
            prolificReached ? " stage-next-reached" : ""
          }`}
        >
          <StageHead name="Pavlovia repository">
            {pavloviaState === "live" ? "" : "2"}
          </StageHead>
          {/* The repository's name is the top entry; its status patch follows. */}
          {pavlovia ? (
            <>
              {repoName && <p className="stage-name">{repoName}</p>}
              <StageStatus
                text={pavloviaText}
                mode={pavloviaMode}
                look={pavloviaRunning ? "green" : ""}
              />
            </>
          ) : (
            <p className="stage-main">None yet</p>
          )}
        </div>

        <div className={`stage stage-${prolificState}`}>
          <StageHead name="Prolific online recruiter">
            {prolificState === "done" ? (
              <i className="bi bi-check"></i>
            ) : prolificReached ? (
              ""
            ) : (
              "3"
            )}
          </StageHead>
          {/* The Prolific study's name is always the top entry, once
              there is a repository: EasyEyes gives the Prolific study that
              name. It is gray, like "None yet", until the study exists. */}
          {pavlovia && prolificName && (
            <p className="stage-name">{prolificName}</p>
          )}
          {/* The count ("3/10 in progress") is plain text, and is shown
              once the study has been published: live, paused, awaiting
              review, completed. A draft has no count. The status word is in
              a patch beside the count, except while the study is live, when
              the green node above already says so. */}
          {prolific ? (
            <>
              {prolificReached && prolificText && (
                <p className="stage-count">{prolificText}</p>
              )}
              {prolificState !== "live" && prolificMode && (
                <StageStatus mode={prolificMode} look={prolificLook} />
              )}
            </>
          ) : (
            <p className="stage-main">None yet</p>
          )}
        </div>
      </div>
    </section>
  );
};

export default StudyStages;
