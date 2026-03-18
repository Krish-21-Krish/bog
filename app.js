// --- Data & Constants ---
const CLAMP = (val, min = 0, max = 100) => Math.max(min, Math.min(max, val));
const randomRange = (min, max) => Math.random() * (max - min) + min;

const COUNTRY_PROFILES = [
    { id: 'Germany', name: 'Germany', type: 'Aggressive', startEconomy: 70, startMilitary: 90, startStability: 80, color: 'var(--accent-red)' },
    { id: 'USA', name: 'United States', type: 'Strategic', startEconomy: 90, startMilitary: 60, startStability: 90, color: 'var(--accent-blue)' },
    { id: 'USSR', name: 'USSR / Russia', type: 'Aggressive', startEconomy: 60, startMilitary: 85, startStability: 70, color: '#f87171' },
    { id: 'India', name: 'India', type: 'Defensive', startEconomy: 40, startMilitary: 40, startStability: 50, color: 'var(--accent-gold)' },
];

let runHistory = []; // Stores experimentation log

// --- Engine Classes ---

class GlobalEvent {
    constructor(type, participants, name) {
        this.id = Math.random().toString(36).substr(2, 9);
        this.type = type; // "Diplomatic Dispute", "War", "Economic Pact", "Alliance"
        this.participants = participants; // array of country IDs
        this.name = name;
        this.stage = 1; // 0 = Resolution, 1 = Initiation, 2 = Escalation, 3 = Peak
        this.duration = 0; // years active
        this.interactedThisYear = false;
    }

    advanceStage(delta) {
        this.stage = CLAMP(this.stage + delta, 0, 3);
    }
}

class CountryAgent {
    constructor(profile, scenarioModifier) {
        this.id = profile.id;
        this.name = profile.name;
        this.type = profile.type;
        this.color = profile.color;

        this.metrics = {
            Economy: profile.startEconomy + (scenarioModifier.economy || 0),
            Military: profile.startMilitary + (scenarioModifier.military || 0),
            Stability: profile.startStability + (scenarioModifier.stability || 0)
        };
        // Normalize metrics
        this.metrics.Economy = CLAMP(this.metrics.Economy);
        this.metrics.Military = CLAMP(this.metrics.Military);
        this.metrics.Stability = CLAMP(this.metrics.Stability);

        this.isDefeated = false;
        this.status = "Preparing for the decade ahead.";
    }

    updateMetric(key, delta) {
        if (this.metrics[key] !== undefined) {
            this.metrics[key] = CLAMP(this.metrics[key] + delta);
        }
    }

    // Returns an array of valid actions, sorted by score. The first is the "proposed" action.
    evaluateAllActions(state, relations, strategy = null) {
        if (this.isDefeated) return [];

        let actions = [
            { name: "Focus on Domestic Economy", weight: 30, changes: { Economy: 5, Stability: 2 }, type: "Economy" },
            { name: "Military Buildup", weight: 20, changes: { Military: 5, Economy: -2 }, type: "System" },
            { name: "Propaganda Campaign", weight: 10, changes: { Stability: 5, Economy: -1 }, type: "System" }
        ];

        // Conditional Actions
        if (this.metrics.Stability < 30) {
            actions.push({ name: "Suppress Internal Unrest", weight: 60, changes: { Stability: 15, Military: -5 }, type: "Crisis" });
            if (Math.random() > 0.8) {
                actions.push({ name: "Internal Revolution!", weight: 150, changes: { Stability: 30, Economy: -20, Military: -20 }, type: "Crisis" });
            }
        }

        let activeEvents = state.activeEvents.filter(e => e.participants.includes(this.id));
        let eventsByTarget = {};
        for (let e of activeEvents) {
            let target = e.participants.find(p => p !== this.id);
            if (target) {
                if (!eventsByTarget[target]) eventsByTarget[target] = [];
                eventsByTarget[target].push(e);
            }
        }

        // Diplomacy / Geopolitics
        for (let target of state.getActiveCountries()) {
            if (target.id === this.id || target.isDefeated) continue;
            let rel = relations.get(this.id, target.id);
            let targetEvents = eventsByTarget[target.id] || [];

            let activeDisputes = targetEvents.filter(e => e.type === "Diplomatic Dispute" || e.type === "War");

            // Hostile actions
            if (rel < -40) {
                if (activeDisputes.length > 0) {
                    let dispute = activeDisputes[0];
                    if (dispute.type === "War") {
                        actions.push({ name: `Push Offensive against ${target.name}`, weight: 60, target: target.id, eventId: dispute.id, eventAction: 'escalate', changes: { Military: -5, Economy: -5 }, relDelta: -5, type: "War" });
                        actions.push({ name: `Offer Ceasefire to ${target.name}`, weight: this.metrics.Military < 30 ? 80 : 10, target: target.id, eventId: dispute.id, eventAction: 'deescalate', changes: { Stability: 5 }, relDelta: 10, type: "Diplomacy" });
                    } else { // Diplomatic Dispute
                        if (rel < -70 && this.metrics.Military > 60 && dispute.stage >= 2) {
                            let warWeight = this.type === 'Aggressive' ? 80 : 30;
                            // War initiation (escalates dispute into War)
                            actions.push({ name: `Declare War on ${target.name}!`, weight: warWeight, target: target.id, eventId: dispute.id, eventAction: 'escalate_to_war', changes: { Military: -15, Economy: -10 }, relDelta: -30, type: "War" });
                        } else {
                            actions.push({ name: `Escalate dispute with ${target.name}`, weight: 40, target: target.id, eventId: dispute.id, eventAction: 'escalate', changes: { Economy: -2 }, relDelta: -10, type: "Diplomacy" });
                            actions.push({ name: `Seek diplomatic resolution with ${target.name}`, weight: 20, target: target.id, eventId: dispute.id, eventAction: 'deescalate', changes: { Stability: 2 }, relDelta: 15, type: "Diplomacy" });
                        }
                    }
                } else {
                    // Check Cooldown
                    let recentDispute = state.eventHistory.find(e => e.participants.includes(this.id) && e.participants.includes(target.id) && e.type === "Diplomatic Dispute" && (state.year - e.resolvedYear) < 5);
                    if (!recentDispute) {
                        actions.push({ name: `Sanction ${target.name}`, weight: 40, target: target.id, changes: { Economy: -2 }, relDelta: -10, type: "Diplomacy", initiateEvent: "Diplomatic Dispute" });
                    } else {
                        // Cooldown active, just generic minor hostile action
                        actions.push({ name: `Condemn ${target.name}`, weight: 10, target: target.id, changes: {}, relDelta: -2, type: "Diplomacy" });
                    }
                }
            }

            // Friendly actions
            if (rel > 50) {
                let activePacts = targetEvents.filter(e => e.type === "Economic Pact" || e.type === "Alliance");
                if (activePacts.length > 0) {
                    let pact = activePacts[0];
                    actions.push({ name: `Deepen ties with ${target.name}`, weight: 40, target: target.id, eventId: pact.id, eventAction: 'escalate', changes: { Economy: 5 }, relDelta: 5, type: "Economy" });
                } else {
                    let recentPact = state.eventHistory.find(e => e.participants.includes(this.id) && e.participants.includes(target.id) && (e.type === "Economic Pact" || e.type === "Alliance") && (state.year - e.resolvedYear) < 5);
                    if (!recentPact) {
                        actions.push({ name: `Trade Deal with ${target.name}`, weight: 50, target: target.id, changes: { Economy: 8 }, relDelta: 5, type: "Economy", initiateEvent: "Economic Pact" });
                    } else {
                        actions.push({ name: `Praise ${target.name} Leadership`, weight: 15, target: target.id, changes: {}, relDelta: 2, type: "Diplomacy" });
                    }
                }

                if (rel > 80 && this.type === 'Strategic') {
                    if (!activePacts.find(e => e.type === "Alliance")) {
                        actions.push({ name: `Sign Treaty with ${target.name}`, weight: 30, target: target.id, changes: { Stability: 5 }, relDelta: 10, type: "Alliance", initiateEvent: "Alliance" });
                    }
                }
            }
        }

        actions.forEach(a => {
            a.score = a.weight * randomRange(0.8, 1.2);
            if (strategy) {
                if (strategy === "Military Expansion" && (a.type === "Military" || a.type === "War" || a.type === "System")) a.score *= 5;
                if (strategy === "Economic Growth" && a.type === "Economy") a.score *= 5;
                if (strategy === "Diplomatic Alliances" && (a.type === "Diplomacy" || a.type === "Alliance")) a.score *= 5;
                if (strategy === "Internal Stabilization" && (a.type === "System" || a.type === "Crisis")) a.score *= 5;
                if (strategy === "Neutral Stance" && a.type === "War") a.score *= 0.1;
                if (strategy === "Neutral Stance" && a.type === "Economy") a.score *= 2;
            }
        });
        actions.sort((a, b) => b.score - a.score);
        return actions;
    }
}

class DiplomacyMatrix {
    constructor(countries, scenarioTensionModifier) {
        this.relations = {};
        countries.forEach(c => {
            this.relations[c] = {};
            countries.forEach(t => {
                if (c !== t) {
                    let base = 0;
                    if ((c === 'USA' && t === 'USSR') || (c === 'USSR' && t === 'USA')) base = -20;
                    if ((c === 'Germany' && t === 'USSR') || (c === 'USSR' && t === 'Germany')) base = -50;
                    if ((c === 'USA' && t === 'Germany') || (c === 'Germany' && t === 'USA')) base = -40;

                    this.relations[c][t] = CLAMP(base + randomRange(-15, 15) + scenarioTensionModifier, -100, 100);
                }
            });
        });
    }

    get(c1, c2) { return this.relations[c1][c2]; }
    update(c1, c2, delta) {
        if (this.relations[c1] && this.relations[c1][c2] !== undefined) {
            this.relations[c1][c2] = CLAMP(this.relations[c1][c2] + delta, -100, 100);
            this.relations[c2][c1] = CLAMP(this.relations[c2][c1] + delta, -100, 100);
        }
    }
}

class GeopoliticsEngine {
    constructor(selectedCountryIds, scenarioId) {
        this.year = 1939;

        let initialTension = 20;
        let cMod = { economy: 0, military: 0, stability: 0 };
        let rMod = 0;

        if (scenarioId === 'high-tension') {
            initialTension = 80;
            cMod.military = 10;
            cMod.stability = -10;
            rMod = -30;
        } else if (scenarioId === 'peaceful') {
            initialTension = 0;
            cMod.military = -20;
            rMod = 40;
        } else if (scenarioId === 'economic-crisis') {
            cMod.economy = -50;
            cMod.stability = -20;
        }

        this.globalTension = initialTension;
        let activeProfiles = COUNTRY_PROFILES.filter(p => selectedCountryIds.includes(p.id));
        this.agents = activeProfiles.map(p => new CountryAgent(p, cMod));
        this.diplomacy = new DiplomacyMatrix(this.agents.map(a => a.id), rMod);
        this.scenarioId = scenarioId;

        this.activeEvents = [];
        this.eventHistory = [];
    }

    getActiveCountries() { return this.agents.filter(a => !a.isDefeated); }
    getAgent(id) { return this.agents.find(a => a.id === id); }

    // Phase 1: Generate proposed actions
    generateTurnActions() {
        if (this.year >= 2025) return null;
        let actions = [];
        for (let agent of this.getActiveCountries()) {
            let possibleActions = agent.evaluateAllActions(this, this.diplomacy);
            if (possibleActions.length > 0) {
                actions.push({
                    agent: agent,
                    proposedAction: possibleActions[0],
                    alternatives: possibleActions.slice(1, 4) // Keep top 3 alternatives
                });
            }
        }
        return actions;
    }

    // Phase 2: Resolve the chosen actions
    resolveTurn(turnActions) {
        this.year++;
        let logs = [];
        let tensionDelta = -2;

        this.activeEvents.forEach(e => e.interactedThisYear = false);

        for (let { agent, action } of turnActions) {
            agent.status = action.name;

            for (const [key, val] of Object.entries(action.changes || {})) {
                agent.updateMetric(key, val);
            }

            let logText = `${agent.name} decided to ${action.name}.`;

            if (action.target) {
                let targetAgent = this.getAgent(action.target);
                if (action.relDelta) {
                    this.diplomacy.update(agent.id, action.target, action.relDelta);
                }

                if (action.initiateEvent) {
                    let newEvent = new GlobalEvent(action.initiateEvent, [agent.id, action.target], `${action.initiateEvent} (${agent.name} & ${targetAgent.name})`);
                    newEvent.interactedThisYear = true;
                    this.activeEvents.push(newEvent);

                    if (action.initiateEvent === "Diplomatic Dispute") {
                        logText = `Tensions boiled over as ${agent.name} initiated a diplomatic dispute with ${targetAgent.name}.`;
                    } else if (action.initiateEvent === "Economic Pact") {
                        logText = `${agent.name} and ${targetAgent.name} formed a new economic pact, boosting trade.`;
                    } else if (action.initiateEvent === "Alliance") {
                        logText = `A historic treaty was signed! ${agent.name} and ${targetAgent.name} are now formally allied.`;
                    }
                } else if (action.eventId) {
                    let ev = this.activeEvents.find(e => e.id === action.eventId);
                    if (ev) {
                        ev.interactedThisYear = true;
                        if (action.eventAction === 'escalate') {
                            ev.advanceStage(1);
                            if (ev.type === "Diplomatic Dispute") logText = `The ongoing dispute between ${agent.name} and ${targetAgent.name} escalated further.`;
                            if (ev.type === "War") logText = `${agent.name} pushed a fierce offensive in the war against ${targetAgent.name}, intensifying the conflict.`;
                            if (ev.type === "Economic Pact" || ev.type === "Alliance") logText = `${agent.name} deepened its cooperative ties with ${targetAgent.name}.`;
                        } else if (action.eventAction === 'deescalate') {
                            ev.advanceStage(-1);
                            if (ev.type === "Diplomatic Dispute") logText = `${agent.name} extended an olive branch, seeking to cool the dispute with ${targetAgent.name}.`;
                            if (ev.type === "War") logText = `Exhausted by conflict, ${agent.name} offered a ceasefire to ${targetAgent.name}.`;
                        } else if (action.eventAction === 'escalate_to_war') {
                            ev.type = "War";
                            ev.stage = 2; // Peak
                            logText = `MAJOR SHIFT: The diplomatic crisis has broken down! ${agent.name} declared war on ${targetAgent.name}!`;
                        }
                    }
                }

                if (action.type === "War" || action.eventAction === 'escalate_to_war') {
                    tensionDelta += (action.eventAction === 'escalate_to_war' ? 15 : 10);
                    targetAgent.updateMetric('Military', -15);
                    targetAgent.updateMetric('Stability', -10);
                    targetAgent.updateMetric('Economy', -15);

                    if (targetAgent.metrics.Military < 10 && targetAgent.metrics.Stability < 20) {
                        targetAgent.isDefeated = true;
                        targetAgent.status = "Government collapsed due to overwhelming war.";
                        logs.push({ type: "System", text: `MAJOR SHIFT: ${targetAgent.name}'s government has completely collapsed under military pressure!` });
                        tensionDelta -= 20;

                        // Mark any active wars involving this country as resolved
                        this.activeEvents.forEach(e => {
                            if (e.participants.includes(targetAgent.id)) e.stage = 0;
                        });
                    }
                } else if (action.type === "Alliance" || action.initiateEvent === "Alliance") {
                    tensionDelta -= 5;
                    targetAgent.updateMetric('Stability', 5);
                } else if (action.type === "Diplomacy" && action.changes && action.changes.Economy < 0) {
                    targetAgent.updateMetric('Economy', action.changes.Economy);
                    tensionDelta += 2;
                } else if (action.type === "Economy" && action.changes && action.changes.Economy > 0 && action.target) {
                    targetAgent.updateMetric('Economy', action.changes.Economy);
                    tensionDelta -= 1;
                }
            } else if (action.type === "Crisis") {
                tensionDelta += 5;
            }

            logs.push({
                type: action.type,
                actorColor: agent.color,
                actorName: agent.name,
                text: logText
            });
        }

        // Process event life cycles
        for (let i = this.activeEvents.length - 1; i >= 0; i--) {
            let ev = this.activeEvents[i];
            ev.duration++;

            if (!ev.interactedThisYear) {
                ev.advanceStage(-1); // Naturally declines if ignored
            }

            if (ev.stage === 0 && ev.duration > 1) {
                // Resolved
                ev.resolvedYear = this.year;
                this.eventHistory.push(ev);
                this.activeEvents.splice(i, 1);

                let p1 = this.getAgent(ev.participants[0]);
                let p2 = this.getAgent(ev.participants[1]);
                let pNames = p1 && p2 ? `${p1.name} and ${p2.name}` : "nations";

                if (ev.type === "Diplomatic Dispute") {
                    logs.push({ type: "Diplomacy", text: `The diplomatic standoff between ${pNames} gradually faded away without further escalation.` });
                } else if (ev.type === "War") {
                    logs.push({ type: "War", text: `With neither side pushing forward, the war between ${pNames} ground to a halt and a tenuous peace was established.` });
                } else if (ev.type === "Economic Pact") {
                    logs.push({ type: "Economy", text: `The major economic pact between ${pNames} ran its course and relations normalized.` });
                }
            }
        }

        this.globalTension = CLAMP(this.globalTension + tensionDelta, 0, 100);
        return { year: this.year, logs: logs };
    }
}

// --- UI Controller ---
const UI = {
    engine: null,
    playerCountryId: null,
    pendingActions: null,
    currentStrategy: null,

    init() {
        this.cacheDOM();
        this.renderSetup();
        this.bindEvents();
    },

    cacheDOM() {
        this.overlay = document.getElementById('setup-overlay');
        this.countrySelection = document.getElementById('country-selection');
        this.btnStart = document.getElementById('btn-start-sim');
        this.setupError = document.getElementById('setup-error');
        this.scenarioSelect = document.getElementById('scenario-select');
        this.playerSelect = document.getElementById('player-select');
        this.expLog = document.getElementById('experimentation-log');
        this.runHistoryList = document.getElementById('run-history-list');
        this.autopilotSwitch = document.getElementById('autopilot-switch');

        this.appContainer = document.getElementById('app-container');
        this.yearVal = document.getElementById('current-year-val');
        this.btnNext = document.getElementById('btn-next-step');
        this.btnJump = document.getElementById('btn-jump-2025');
        this.btnReset = document.getElementById('btn-reset');

        this.tensionBar = document.getElementById('tension-bar');
        this.tensionVal = document.getElementById('tension-val');
        this.agentsList = document.getElementById('agents-list');
        this.timelineFeed = document.getElementById('timeline-feed');
        this.diplomacyMatrix = document.getElementById('diplomacy-matrix');

        // Modals & Panels
        this.interventionsBox = document.getElementById('interventions-box');
        this.interventionSelect = document.getElementById('intervention-select');
        this.btnApplyInterv = document.getElementById('btn-apply-intervention');
        this.intervStatus = document.getElementById('intervention-status');

        this.decisionOverlay = document.getElementById('decision-overlay');
        this.decisionPrompt = document.getElementById('decision-prompt');
        this.strategySelect = document.getElementById('strategy-select');
        this.btnApproveStrategy = document.getElementById('btn-approve-strategy');
    },

    renderSetup() {
        // Render country grid
        this.countrySelection.innerHTML = '';
        COUNTRY_PROFILES.forEach(p => {
            const div = document.createElement('div');
            div.className = 'country-option';
            div.dataset.id = p.id;
            div.innerHTML = `<h4>${p.name}</h4><p>Type: ${p.type}</p>`;
            div.addEventListener('click', () => {
                div.classList.toggle('selected');
                this.validateSetup();
            });
            this.countrySelection.appendChild(div);
        });

        document.querySelector('[data-id="USA"]').classList.add('selected');
        document.querySelector('[data-id="USSR"]').classList.add('selected');
        document.querySelector('[data-id="Germany"]').classList.add('selected');
        this.validateSetup();

        // Render Run History
        if (runHistory.length > 0) {
            this.expLog.style.display = 'block';
            this.runHistoryList.innerHTML = runHistory.map((run, i) => `
                <div class="run-entry">
                    <strong>Run ${i + 1}:</strong> ${run.player} | Scenario: ${run.scenario} <br>
                    Ended Year: ${run.year} | Tension: ${Math.round(run.tension)}%
                </div>
            `).join("");
        }
    },

    validateSetup() {
        const selected = Array.from(document.querySelectorAll('.country-option.selected'));

        // Update Player Select Dropdown
        const currentVal = this.playerSelect.value;
        this.playerSelect.innerHTML = `<option value="spectator">Spectator (AI Only)</option>`;
        selected.forEach(el => {
            const id = el.dataset.id;
            const name = COUNTRY_PROFILES.find(p => p.id === id).name;
            this.playerSelect.insertAdjacentHTML('beforeend', `<option value="${id}">${name}</option>`);
        });
        // reselect if still valid
        if (selected.find(el => el.dataset.id === currentVal)) this.playerSelect.value = currentVal;

        // Validation
        if (selected.length >= 2 && selected.length <= 4) {
            this.btnStart.disabled = false;
            this.setupError.textContent = "";
        } else {
            this.btnStart.disabled = true;
            this.setupError.textContent = "Please select between 2 and 4 countries.";
        }
    },

    bindEvents() {
        this.btnStart.addEventListener('click', () => this.startSimulation());
        this.btnNext.addEventListener('click', () => this.advanceYearStep(false));
        this.btnJump.addEventListener('click', () => this.advanceTo2025());
        this.btnReset.addEventListener('click', () => this.resetSimulation());

        this.btnApplyInterv.addEventListener('click', () => this.applyIntervention());

        this.btnApproveStrategy.addEventListener('click', () => this.resolveStrategy());

        const timelineSwitch = document.getElementById('timeline-view-switch');
        if (timelineSwitch) {
            timelineSwitch.addEventListener('change', (e) => {
                if (e.target.checked) {
                    this.timelineFeed.classList.remove('summarized-view');
                } else {
                    this.timelineFeed.classList.add('summarized-view');
                }
            });
            // default to detailed (checked) or summarized (unchecked) based on HTML set state. Let's force summarized as default if desired, or detailed.
            if (!timelineSwitch.checked) this.timelineFeed.classList.add('summarized-view');
        }
    },

    startSimulation() {
        const selectedElements = Array.from(document.querySelectorAll('.country-option.selected'));
        const ids = selectedElements.map(el => el.dataset.id);
        const scenario = this.scenarioSelect.value;
        this.playerCountryId = this.playerSelect.value !== "spectator" ? this.playerSelect.value : null;

        this.engine = new GeopoliticsEngine(ids, scenario);

        // Reset UI Panels
        this.timelineFeed.innerHTML = `
            <div class="timeline-entry system-entry">
                <span class="entry-year">1939</span>
                <p>The stage is set. Scenario: <strong>${scenario}</strong>. How will history unfold?</p>
            </div>
        `;
        this.btnNext.disabled = false;
        this.btnNext.textContent = "Advance Year";
        this.btnJump.disabled = false;

        this.interventionsBox.style.display = this.playerCountryId ? 'block' : 'none';

        this.overlay.classList.remove('active');
        this.appContainer.style.display = 'flex';
        this.renderDashboard();
    },

    applyIntervention() {
        if (!this.engine) return;
        const type = this.interventionSelect.value;
        let pAgent = this.engine.getAgent(this.playerCountryId);

        if (type === 'boost-economy' && pAgent) pAgent.updateMetric('Economy', 15);
        if (type === 'boost-military' && pAgent) pAgent.updateMetric('Military', 15);
        if (type === 'stir-unrest' && pAgent) pAgent.updateMetric('Stability', -15);
        if (type === 'peace-summit') this.engine.globalTension = CLAMP(this.engine.globalTension - 20);

        this.intervStatus.style.display = 'block';
        this.intervStatus.style.opacity = '1';
        setTimeout(() => { this.intervStatus.style.opacity = '0'; }, 2000);
        this.renderDashboard();
    },

    advanceYearStep(isJumping) {
        if (this.engine.year >= 2025) return;

        let proposed = this.engine.generateTurnActions();
        if (!proposed) {
            this.endSimulation();
            return;
        }

        this.pendingActions = proposed;

        // Check if player agent is acting and we are not skipping
        let playerTurn = proposed.find(p => p.agent.id === this.playerCountryId);
        if (playerTurn && !playerTurn.agent.isDefeated && !isJumping) {
            if (this.autopilotSwitch.checked) {
                // Autopilot enabled: Automatically apply last strategy if exists
                if (this.currentStrategy) {
                    let newActions = playerTurn.agent.evaluateAllActions(this.engine, this.engine.diplomacy, this.currentStrategy);
                    playerTurn.proposedAction = newActions[0];
                }
                this.finishActionResolution();
            } else {
                this.promptUserDecision(playerTurn);
            }
        } else {
            // AI Autoresolve
            this.finishActionResolution();
        }
    },

    promptUserDecision(playerTurnData) {
        this.decisionPrompt.textContent = `As the leader of ${playerTurnData.agent.name}, you must decide the strategy for ${this.engine.year}.`;
        this.decisionOverlay.classList.add('active');
    },

    resolveStrategy() {
        this.decisionOverlay.classList.remove('active');
        this.currentStrategy = this.strategySelect.value;

        let playerTurn = this.pendingActions.find(p => p.agent.id === this.playerCountryId);
        let newActions = playerTurn.agent.evaluateAllActions(this.engine, this.engine.diplomacy, this.currentStrategy);
        playerTurn.proposedAction = newActions[0];

        this.finishActionResolution();
    },

    finishActionResolution() {
        // Flatten to execution array
        let finalActions = this.pendingActions.map(p => ({ agent: p.agent, action: p.proposedAction }));
        let res = this.engine.resolveTurn(finalActions);

        this.appendTimeline(res.year, res.logs);
        this.renderDashboard();

        if (this.engine.year >= 2025) this.endSimulation();
    },

    advanceTo2025() {
        // Fast forward letting AI take over or auto-accepting player defaults
        let batchLogs = [];
        while (this.engine.year < 2025) {
            let proposed = this.engine.generateTurnActions();
            if (!proposed) break;
            let finalActions = proposed.map(p => ({ agent: p.agent, action: p.proposedAction }));
            let res = this.engine.resolveTurn(finalActions);

            // Keep ALL logs, don't filter just majors
            if (res.logs.length > 0) batchLogs.push({ year: res.year, logs: res.logs });
        }

        if (batchLogs.length > 0) this.appendJumpTimeline(batchLogs);
        this.renderDashboard();
        this.endSimulation();
    },

    endSimulation() {
        this.btnNext.disabled = true;
        this.btnJump.disabled = true;
        this.btnNext.textContent = "Simulation Ended";
        this.interventionsBox.style.display = 'none';

        // Log to history
        runHistory.push({
            player: this.playerCountryId || "Spectator",
            scenario: this.engine.scenarioId,
            year: this.engine.year,
            tension: this.engine.globalTension
        });
    },

    resetSimulation() {
        this.appContainer.style.display = 'none';
        this.overlay.className = 'overlay active';
        this.renderSetup();
    },

    renderDashboard() {
        this.yearVal.textContent = this.engine.year;
        this.tensionVal.textContent = Math.round(this.engine.globalTension) + '%';
        this.tensionBar.style.width = this.engine.globalTension + '%';

        this.agentsList.innerHTML = '';
        this.engine.agents.forEach(agent => {
            let opacity = agent.isDefeated ? 0.4 : 1;
            let playerBadge = (agent.id === this.playerCountryId) ? `<span style="color:#eab308; font-size:0.7em;"> ★ PLAYER</span>` : '';
            const html = `
                <div class="agent-card" style="border-left: 3px solid ${agent.color}; opacity: ${opacity};">
                    <div class="agent-header">
                        <span class="agent-name">${agent.name} ${agent.isDefeated ? '(Fallen)' : ''}${playerBadge}</span>
                        <span class="agent-type">${agent.type}</span>
                    </div>
                    <div class="agent-metrics">
                        <div class="agent-metric">
                            <span class="agent-metric-label">Economy</span>
                            <div class="metric-bar-container"><div class="metric-bar color-Economy" style="width: ${Math.round(agent.metrics.Economy)}%"></div></div>
                        </div>
                        <div class="agent-metric">
                            <span class="agent-metric-label">Military</span>
                            <div class="metric-bar-container"><div class="metric-bar color-Military" style="width: ${Math.round(agent.metrics.Military)}%"></div></div>
                        </div>
                        <div class="agent-metric">
                            <span class="agent-metric-label">Stability</span>
                            <div class="metric-bar-container"><div class="metric-bar color-Stability" style="width: ${Math.round(agent.metrics.Stability)}%"></div></div>
                        </div>
                    </div>
                    <div style="font-size: 0.8rem; margin-top: 1rem; color: #94a3b8; font-style: italic;">"${agent.status}"</div>
                </div>
            `;
            this.agentsList.insertAdjacentHTML('beforeend', html);
        });

        this.diplomacyMatrix.innerHTML = '';
        const activeIds = this.engine.agents.map(a => a.id);
        let pairsDrawn = new Set();
        for (let c1 of activeIds) {
            for (let c2 of activeIds) {
                if (c1 === c2) continue;
                let pairKey = [c1, c2].sort().join("-");
                if (pairsDrawn.has(pairKey)) continue;
                pairsDrawn.add(pairKey);

                let val = this.engine.diplomacy.get(c1, c2);
                let statusClass = val > 30 ? 'status-Allied' : (val < -30 ? 'status-Hostile' : 'status-Neutral');
                let statusText = val > 30 ? 'Friendly' : (val < -30 ? 'Hostile' : 'Neutral');
                let pct = (val + 100) / 2;
                let barColor = val > 0 ? "var(--accent-blue)" : "var(--accent-red)";

                const html = `
                    <div class="matrix-row">
                        <div class="matrix-pair">
                            <span>${c1} ↔ ${c2}</span>
                            <span class="matrix-status ${statusClass}">${statusText} (${Math.round(val)})</span>
                        </div>
                        <div class="relation-bar-track">
                            <div class="relation-bar-fill" style="width: ${pct}%; background-color: ${barColor};"></div>
                        </div>
                    </div>
                `;
                this.diplomacyMatrix.insertAdjacentHTML('beforeend', html);
            }
        }
    },

    appendTimeline(year, logs) {
        let hasMajor = false;
        let logHTML = logs.map(l => {
            let actorSpan = l.actorName ? `<span class="event-type" style="color: ${l.actorColor}">[${l.actorName}]</span> ` : '';
            let isMinor = (l.type === "Economy" || l.type === "Diplomacy") ? "minor" : "";
            if (!isMinor) hasMajor = true;
            return `
            <div class="event-item ${isMinor}">
                <span class="event-type type-${l.type}">${l.type.toUpperCase()}</span> 
                <span class="event-desc">${actorSpan}${l.text}</span>
            </div>
        `}).join("");

        let emptyMajorClass = hasMajor ? "" : "empty-major";

        const el = document.createElement('div');
        el.className = `timeline-entry ${emptyMajorClass}`;
        el.innerHTML = `
            <span class="entry-year">${year}</span>
            <div class="event-items">
                ${logHTML}
            </div>
        `;
        this.timelineFeed.appendChild(el);
        this.timelineFeed.scrollTop = this.timelineFeed.scrollHeight;
    },

    appendJumpTimeline(batchLogs) {
        let eventsHTML = batchLogs.map(batch => {
            let yearEvents = batch.logs.map(l => {
                let isMinor = (l.type === "Economy" || l.type === "Diplomacy") ? "minor" : "";
                let actorSpan = l.actorName ? `<span class="event-type" style="color: ${l.actorColor}">[${l.actorName}]</span> ` : '';
                return `<div class="event-item ${isMinor}">
                    <span class="event-type type-${l.type}">${l.type.toUpperCase()}</span> 
                    <span class="event-desc">${actorSpan}${l.text}</span>
               </div>`;
            }).join("");

            return `
            <div class="timeline-entry">
                <span class="entry-year">${batch.year}</span>
                <div class="event-items">
                    ${yearEvents}
                </div>
            </div>`;
        }).join("");

        if (eventsHTML === "") eventsHTML = "<div style='font-size: 0.85rem; color: #94a3b8;'>A period of remarkable stability without major global warfare or revolution.</div>";

        const el = document.createElement('div');
        el.className = 'jump-data-container';
        el.innerHTML = eventsHTML;
        this.timelineFeed.appendChild(el);

        let finalEl = document.createElement('div');
        finalEl.className = 'timeline-entry system-entry';
        finalEl.innerHTML = `<span class="entry-year">2025</span><p>The dawn of 2025. The geopolitical landscape has fundamentally shifted from its 1939 realities.</p>`;
        this.timelineFeed.appendChild(finalEl);
        this.timelineFeed.scrollTop = this.timelineFeed.scrollHeight;
    }
}

document.addEventListener('DOMContentLoaded', () => UI.init());
