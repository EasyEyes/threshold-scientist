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

// A fixed value of the study (_language): its name, then its value on a white
// highlight.
const Fact = ({ label, value }) => (
  <div className="stage-fact">
    <dt>{label}</dt>
    <dd>
      {(value ?? "")
        .toString()
        .split(", ")
        .map((part, index) => (
          <span className="stage-hl" key={index}>
            {part}
          </span>
        ))}
    </dd>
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

// The estimated time. The text is "EasyEyes=28, _online2Minutes=40": two
// estimates, each a name and a number of minutes. EasyEyes is our own rule of
// thumb, worked out from the table; _online2Minutes is what the table itself
// says. Each is shown as its name, an equals sign, and the number with its
// unit on a white highlight. A study compiled long ago may have only a bare
// number, which is shown on its own.
const EstimatedTime = ({ value }) => (
  <div className="stage-fact stage-fact-time">
    <dt>Estimated time</dt>
    <dd>
      {(value ?? "")
        .toString()
        .split(", ")
        .map((part, index) => {
          const at = part.indexOf("=");
          const name = at === -1 ? "" : part.slice(0, at);
          const amount = at === -1 ? part : part.slice(at + 1);
          return (
            <span className="stage-eq" key={index}>
              {name && (
                <>
                  <span className="stage-eq-name">{name}</span>
                  <span className="stage-eq-sign">=</span>
                </>
              )}
              <span className="stage-hl">{withMinutes(amount)}</span>
            </span>
          );
        })}
    </dd>
  </div>
);

const StudyStages = ({
  file,
  language,
  phrasesColumnName,
  minutes,
  pavlovia,
  pavloviaRunning,
  prolific,
}) => {
  const [pavloviaMode, pavloviaText] = splitStatus(pavlovia);
  const [prolificMode, prolificText] = splitStatus(prolific);
  const pavloviaState = !pavlovia ? "todo" : pavloviaRunning ? "live" : "wait";
  // "todo" (no study), "draft", "live", "hold", "done", or "on" (see above).
  const prolificState = !prolific
    ? "todo"
    : PROLIFIC_LOOK[prolificMode.toLowerCase()] || "on";
  const prolificReached = !["todo", "draft"].includes(prolificState);
  const prolificChip =
    prolificState === "live" || prolificState === "done"
      ? " stage-chip-green"
      : prolificState === "hold"
      ? " stage-chip-amber"
      : "";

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
          <dl className="stage-facts">
            <Fact label="_language" value={language} />
            {phrasesColumnName && (
              <Fact label="_phrasesColumnName" value={phrasesColumnName} />
            )}
            {minutes && <EstimatedTime value={minutes} />}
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
          {pavlovia ? (
            <>
              <p
                className={`stage-main${
                  pavloviaText.length > 34 ? " stage-main-long" : ""
                }`}
              >
                {pavloviaText}
              </p>
              {pavloviaMode && (
                <div className="stage-tags">
                  <p
                    className={`stage-chip${
                      pavloviaRunning ? " stage-chip-green" : ""
                    }`}
                  >
                    {pavloviaMode}
                  </p>
                </div>
              )}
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
          {prolific ? (
            <>
              <p
                className={`stage-main${
                  prolificText.length > 34 ? " stage-main-long" : ""
                }`}
              >
                {prolificText}
              </p>
              {prolificMode && (
                <div className="stage-tags">
                  <p className={`stage-chip${prolificChip}`}>{prolificMode}</p>
                </div>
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
