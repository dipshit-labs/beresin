# Beresin product research and agent design

This document summarizes interview findings, product decisions, the proposed agent workflow, how Beresin meets the competition criteria, and open questions. Its sources are interviews with designers and the official competition guide.

The document distinguishes **interview evidence**, **product decisions**, and **open questions**. It does not describe the technology stack or code implementation.

## 1. Evidence of the problem

### Interview evidence

- **Conflicting deadlines and project cancellations.** One interviewee said deadlines for different clients often conflict. The designer renegotiates deadlines when there is room to move them. When the schedule is full, the designer sometimes has to cancel a project.
- **Platforms for portfolios, direct messages for orders.** One interviewee uses a platform mainly as a portfolio. Orders usually arrive through direct messages on social media.
- **Turnaround starts when the Proposal is accepted.** One interviewee explained that even if a client gives a preferred date when submitting a Request, the turnaround period does not start until the Proposal is accepted.

### Limits of the evidence

- Uncertainty about what revisions cover and which license applies is relevant to the creative Commission workflow. It does not validate buyer discovery.
- The interview transcripts do not confirm who accepts a Proposal on external platforms such as VGen.
- The official [VGen](https://help.vgen.co/hc/en-us/articles/12728317172119-2-Add-a-service) and [Dubsado](https://help.dubsado.com/en/articles/15546565-intro-to-scheduling-in-dubsado) documentation provides examples of Service and scheduling patterns for comparison. It does not validate the market for Beresin.

## 2. Product positioning and user workflow

### Product decisions

- **Primary users.** Beresin is for individual freelance Designers only. It does not support studios or team membership.
- **Public Commission page.** Prospective Clients can find and view the Services of a specific designer. A directory that lists multiple designers is not required.
- **Direct messages remain an option.** Designers and Clients can continue to communicate through direct messages on social media. Beresin does not automatically move all conversations into the product.
- **Services come first.** The public page prioritizes Services with work samples and starting prices.
- **Short hybrid Brief form.** Beresin asks for the essentials shared across Services. A Designer can add questions specific to a Service, but only when the answers affect the initial assessment. The form skips information already available from the selected Service or the Client's account.
- **Guest-first access.** A Client is the person requesting work from a designer. A Guest Client can submit a Brief without a Client Account and must verify their identity to gain private access to that Request. The verification method is undecided.
- **Optional Client Account.** A Client can create a Client Account to manage multiple Commissions they have verified access to. Entering an email address does not automatically link a Request or Commission to a Client Account.
- **Stable private Client page.** Each Request has one private page. Its URL stays the same before and after the Agreement.
- **Personal Workspace.** Each Designer has exactly one personal Workspace, and each Workspace belongs to exactly one Designer. The Inbox and Project Tracker are views in that same Workspace. The Designer uses the Inbox to handle Requests before the Agreement and the Project Tracker to manage work after it.
- **Commission lifecycle.** A single Commission covers initial drafting through completion. All Proposal Versions, the Agreement, the Project, and changes made through Change Offers belong to that same Commission. New work after completion is a new Commission, even if it is for the same Client and character.

## 3. Agent workflow and controls before the Agreement

### Product decisions

- **Tool selection before the Agreement.** The agent selects the tools it needs to read Service details and terms, check the workload and schedule, and calculate the offer deterministically.
- **Autonomous Clarification.** The Commission Agent can ask the client for missing essential Brief details in one round without prior designer approval. It cannot negotiate, offer discounts, quote a final price, or promise a delivery date. If the reply leaves gaps, the agent flags them for the designer instead of asking again.
- **Structured private Draft.** Beresin saves the agent's recommendations and open questions as a private Draft for the designer. The agent must not invent terms or schedule availability.
- **Asynchronous execution.** The agent workflow can pause and resume when the client answers the clarification questions.
- **Drafts when Capacity is full.** The agent can still create a Draft when Capacity is full, as long as Intake is open.
- **No automatic Hold.** The designer can leave a Draft alone or ignore it without reserving time in the schedule.
- **Designer review.** The designer reviews the Draft and can edit it, reject it, or send a Proposal. When the designer sends a Proposal that promises a specific date, Beresin rechecks Capacity and the Hold's expiration.
- **Proposal validity and Hold limit.** The current Proposal Version stays valid until a new version replaces it or it expires. A Commission can have at most one Hold.
- **Atomic acceptance.** The client accepts a specific Proposal Version that is still valid. As part of the same operation, Beresin locks the Hold and creates a Project with the status _To Do_ and its milestones. Repeated clicks on the acceptance button must not create duplicates.
- **Limits on model execution.** The product makes no claim that the large language model runs after acceptance. Beresin carries out the approved action using the verified version of the data. The model cannot make commitments directly.
- **Agreement after negotiation in direct messages.** If negotiation takes place in direct messages, the designer manually transfers the material outcomes to Beresin. Beresin does not automatically access the messaging platform. Beresin records the Agreement as official only after the required click in Beresin.

## 4. Capacity, scheduling, and Service policies

### Product decisions

- **Working Hours and exceptions.** The workspace records working days, Working Hours, and exceptions.
- **Separate concepts.** Working Hours and Capacity are distinct. The calendar maps the timeline, time blocks are optional, and the Kanban board tracks work status.
- **Intake controls.** Designers can open or close Intake globally. Closing Intake stops new Requests without interrupting active Projects. Designers can also close each Service independently.
- **Explicit Service policy selection.** The designer selects either the shared default policy or a policy specific to the Service. There is no hidden inheritance hierarchy.
- **Hybrid Service configuration.** The revision policy is structured. The designer writes other terms as free text. Beresin does not infer charges from free text.
- **Designer-set pricing.** The designer sets the base price, add-on prices, rush fee, and any applicable usage rights pricing. Beresin calculates the offer deterministically from those structured prices. Beresin does not support custom pricing rules for now.
- **Designer-set turnaround.** The designer sets the estimated turnaround for each Service. Beresin does not infer turnaround or prices from free time on the calendar.
- **Advisory Capacity checks.** Capacity checks inform decisions at the Draft stage. Beresin does not impose an additional hard cap.

## 5. Workflow after the Agreement

### Product decisions

- **Updates and annotations.** Routine progress updates, comments, and annotations tied to specific points belong to the relevant version of the work.
- **Optional review.** The designer can request a review. The client can approve the work or request changes. The version history records the response. Routine progress updates do not require client approval.
- **Formal Change Offer.** Changes to cost, scope, or dates require a formal Change Offer. The original terms stay in effect until the client accepts the change.
- **Final upload.** The final upload waits for client acceptance. If the client does not respond, Beresin does not automatically mark the Project complete or treat the upload as approved.
- **Agent role after the Agreement.** The agent does not need to run continuously after the parties reach an Agreement. Designers can invoke it when they want help drafting a Change Offer.

## 6. Competition criteria and demo scenarios

The official Tech League competition guide lists four technical criteria for the theme _Agentic Era: Human-AI Collaboration in the Digital Economy_:

1. **Beyond Text Generation.** The system must do more than return text in response to a prompt. It must trigger further computation or system actions.
2. **Tool Calling / Action Execution.** The AI agent must be able to interact programmatically with its environment to achieve the user's goal. Examples include calling internal or external APIs, querying a database, reading or writing files, and triggering third-party webhooks.
3. **Reasoning & Task Decomposition.** The agent must be able to take a high-level instruction from the user, break it into subtasks, and execute them in sequence or adapt as it goes.
4. **Human-in-the-Loop.** The system must have an approval checkpoint. A human chooses the final goal and validates critical decisions before the agent takes irreversible action. Examples include authorizing a transaction, modifying sensitive data, and triggering a risky external action.

### Guidebook access rules

- **Web release.** The web release must be accessible without login or with a demo account.
- **Poster QR preview.** The preview linked by the poster QR code must be accessible without login.

Both must remain active through 19 January 2027 at 23:59 WIB.

### Demo plan

The demo compares two cases side by side:

- **Clear Brief.** The Service, schedule, and scope are clear, so the agent can prepare a Draft immediately.
- **Unclear usage rights and a Capacity conflict.** The commercial license is unclear and schedules overlap. The agent lists what it does not know, shows a Capacity warning, and waits for the designer to decide.

The demo must show actual tool results, a human approval checkpoint, and real changes in system status. It must not show hidden reasoning.

## 7. Deferred topics and open questions

These topics are deferred and have no final decisions:

- **Payments and escrow.** How to process payments, hold funds, and charge administrative fees remains undecided.
- **Non-response rules.** Beresin has not defined what happens if the client or designer does not respond to a Proposal, revision, or final upload within a set period.
- **Notifications and external integrations.** Notifications outside the app and third-party integrations are outside the current scope.
- **Service and terms presets.** Whether to provide ready-made templates for Service types or standard terms remains undecided.
- **Optional browsing.** A directory or other way to discover multiple designers remains optional and is not a core product requirement.
