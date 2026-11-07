import {
  WorkspaceState,
  JourneyDefinition,
  TurnCommand,
} from '@journeyax/journey-core';
import { BusinessPackRelease } from '@journeyax/business-pack';

export type JourneyResolution =
  | { status: 'resolved'; journey: JourneyDefinition }
  | { status: 'ambiguous'; matches: JourneyDefinition[]; reason: string }
  | { status: 'no_match'; reason: string };

export class JourneyResolver {
  /**
   * Resolves the active journey from a Business Pack release.
   * Returns a typed resolution: resolved, ambiguous (multiple equal matches), or no_match.
   * NEVER falls back to journeys[0] blindly.
   */
  resolveJourneyResolution(
    release: BusinessPackRelease,
    workspace: WorkspaceState,
    command?: TurnCommand,
    interpretation?: { intent?: string; candidateFacts?: any }
  ): JourneyResolution {
    if (!release.journeys || release.journeys.length === 0) {
      return { status: 'no_match', reason: 'Release contains no journeys' };
    }

    const rawMessage: string = (command?.message || (command as any)?.userInput || '').trim().toLowerCase();
    const targetIntent = (interpretation?.intent || (command as any)?.intent || '').trim();

    // Check if user answered selected_journey fact
    const selectedJourneyFact =
      workspace?.facts?.['selected_journey']?.value ||
      interpretation?.candidateFacts?.['selected_journey']?.value ||
      (command as any)?.inputFacts?.selected_journey;
    if (selectedJourneyFact) {
      const match = release.journeys.find(
        (j) =>
          j.journeyId === selectedJourneyFact ||
          j.displayName === selectedJourneyFact ||
          j.journeyId.toLowerCase() === String(selectedJourneyFact).toLowerCase() ||
          (j.displayName && j.displayName.toLowerCase() === String(selectedJourneyFact).toLowerCase())
      );
      if (match) return { status: 'resolved', journey: match };
    }

    // 1. Check for intentional journey switch if workspace already has a pinned journey
    // Only an explicit customer request can switch away from the pinned journey.
    // Do not infer a journey switch from short or misspelled answers.
    if (workspace && workspace.journeyId && workspace.journeyId !== 'unassigned') {
      const allowSwitch =
        (release.conversationPolicy as any)?.allowJourneySwitch !== false;

      if (allowSwitch && rawMessage.length > 5) {
        const isExplicitSwitchPhrase =
          /\b(switch to|change to|instead of|cancel this|start over with|different project|change project)\b/i.test(rawMessage) ||
          rawMessage.toLowerCase().startsWith('i want to switch') ||
          rawMessage.toLowerCase().startsWith('switch journey');

        if (isExplicitSwitchPhrase) {
          const otherJourneys = release.journeys.filter((j) => j.journeyId !== workspace.journeyId);
          for (const other of otherJourneys) {
            const switchRequested =
              (other.displayName && rawMessage.toLowerCase().includes(other.displayName.toLowerCase())) ||
              rawMessage.toLowerCase().includes(other.journeyId.toLowerCase()) ||
              other.goals.some((g) => rawMessage.toLowerCase().includes(g.toLowerCase()));
            if (switchRequested) {
              return { status: 'resolved', journey: other };
            }
          }
        }
      }

      const match = release.journeys.find((j) => j.journeyId === workspace.journeyId);
      if (match) return { status: 'resolved', journey: match };
      return {
        status: 'no_match',
        reason: `Workspace journey '${workspace.journeyId}' does not exist in pack '${release.manifest.packId}'`,
      };
    }

    // 2. Explicit journeyId in turn command
    const explicitJourneyId = (command as any)?.journeyId || (command as any)?.inputFacts?.journeyId;
    if (explicitJourneyId) {
      const match = release.journeys.find((j) => j.journeyId === explicitJourneyId);
      if (match) return { status: 'resolved', journey: match };
      return {
        status: 'no_match',
        reason: `Explicit command journey '${explicitJourneyId}' does not exist in pack '${release.manifest.packId}'`,
      };
    }

    // 3. Goal/Policy-based semantic matching using pack-declared triggerIntents, goal phrases, and interpreter intent
    // (Drop capability-name keywords and prefix fuzzing. Score matches and resolve when top score beats runner-up by a margin.)
    const scoredJourneys: { journey: JourneyDefinition; score: number }[] = [];
    for (const j of release.journeys) {
      let score = 0;

      // A. Match against explicit journeyId
      if (targetIntent && j.journeyId.toLowerCase() === targetIntent.toLowerCase()) {
        score += 100;
      }

      // B. Match against explicit triggerIntents in pack routing policy or journey metadata
      const triggerIntents: string[] =
        (j as any).triggerIntents ||
        j.metadata?.triggerIntents ||
        j.metadata?.routingPolicy?.intents ||
        [];
      if (targetIntent && triggerIntents.some((ti) => ti.toLowerCase() === targetIntent.toLowerCase())) {
        score += 80;
      }

      // C. Match against journey goals
      if (targetIntent && Array.isArray(j.goals) && j.goals.some((g) => g.toLowerCase().includes(targetIntent.toLowerCase()))) {
        score += 40;
      }

      // D. Direct phrase match against triggerIntents or goal phrases from customer message
      if (rawMessage.length > 0) {
        for (const ti of triggerIntents) {
          const lowerTi = ti.toLowerCase();
          if (rawMessage === lowerTi) {
            score += 70;
          } else if (rawMessage.includes(lowerTi)) {
            score += 50;
          }
        }

        for (const g of j.goals) {
          const lowerG = g.toLowerCase();
          if (rawMessage.includes(lowerG)) {
            score += 40;
          }
        }

        if (j.displayName && rawMessage.includes(j.displayName.toLowerCase())) {
          score += 50;
        }

        // Token match on pack-declared goals, displayName, and journeyId (NO capability names! NO 4-char prefix fuzzing!)
        const msgTokens = rawMessage.split(/[^a-z0-9]+/).filter((t) => t.length > 2);
        const goalTokens = new Set<string>();
        for (const g of j.goals) {
          for (const t of g.toLowerCase().split(/[^a-z0-9]+/)) {
            if (t.length > 2) goalTokens.add(t);
          }
        }
        if (j.displayName) {
          for (const t of j.displayName.toLowerCase().split(/[^a-z0-9]+/)) {
            if (t.length > 2) goalTokens.add(t);
          }
        }
        for (const t of j.journeyId.toLowerCase().split(/[^a-z0-9]+/)) {
          if (t.length > 2) goalTokens.add(t);
        }
        for (const mt of msgTokens) {
          for (const gt of goalTokens) {
            if (mt === gt || (mt.length >= 4 && gt.startsWith(mt)) || (gt.length >= 4 && mt.startsWith(gt))) {
              score += 10;
              break;
            }
          }
        }
      }

      // E. Match against candidateFacts extracted from model interpretation
      if (interpretation?.candidateFacts && typeof interpretation.candidateFacts === 'object') {
        for (const [k, v] of Object.entries(interpretation.candidateFacts)) {
          const rawVal = (v as any)?.value !== undefined ? (v as any).value : v;
          if (rawVal != null) {
            const factStr = String(rawVal).toLowerCase();
            for (const g of j.goals) {
              const lowerG = g.toLowerCase();
              if (factStr.includes(lowerG) || (lowerG.length >= 4 && factStr.startsWith(lowerG))) {
                score += 35;
                break;
              }
            }
          }
        }
      }

      if (score > 0) {
        scoredJourneys.push({ journey: j, score });
      }
    }

    scoredJourneys.sort((a, b) => b.score - a.score);

    if (scoredJourneys.length === 1 && scoredJourneys[0].score >= 10) {
      return { status: 'resolved', journey: scoredJourneys[0].journey };
    }

    if (scoredJourneys.length > 1) {
      const top = scoredJourneys[0];
      const runnerUp = scoredJourneys[1];
      // Resolve when top score beats runner-up by a clear margin
      if (top.score > runnerUp.score + 10 && top.score >= 20) {
        return { status: 'resolved', journey: top.journey };
      }
      return {
        status: 'ambiguous',
        matches: scoredJourneys.map((s) => s.journey),
        reason: `Ambiguous match: multiple matching journeys for intent '${targetIntent || rawMessage}' (scores: ${scoredJourneys.map((s) => `${s.journey.journeyId}=${s.score}`).join(', ')})`,
      };
    }

    // Check if greeting or empty:
    const isGreeting = ['hi', 'hello', 'hey', 'kia ora', 'good morning', 'good afternoon', 'good evening', 'help'].includes(rawMessage);
    if (isGreeting || !rawMessage) {
      return {
        status: 'no_match',
        reason: 'greeting',
      };
    }

    // Generic Pack-Declared Default Consultant Journey Fallback:
    // When no specific multi-step journey is explicitly resolved, check if the tenant's Business Pack
    // declares a default consultant journey or fallback policy for domain inquiries.
    const defaultJourneyId =
      (release as any).routingPolicy?.defaultJourneyId ||
      release.conversationPolicy?.defaultJourneyId;

    const defaultJourney = defaultJourneyId
      ? release.journeys.find((j) => j.journeyId === defaultJourneyId)
      : release.journeys.find((j) => j.isDefaultConsultant || (j.metadata as any)?.isDefaultConsultant) ||
        // Fallback: the journey that exposes catalog.search capability
        ((release as any).routingPolicy?.fallbackOnCatalogSearch !== false
          ? release.journeys.find((j) =>
              (j as any).allowedCapabilities?.includes('catalog.search') ||
              Object.values(j.stages || {}).some((s) => s.allowedCapabilities?.includes('catalog.search'))
            )
          : undefined);

    // Verify whether this inquiry belongs to the pack's domain:
    // 1. Interpreter extracted domain candidate facts (e.g. tradeCategory, material_category, productQuery)
    // 2. OR customer message or intent matches terms declared in the tenant's vocabulary
    // 3. OR targetIntent matches defaultJourney's triggerIntents or goals
    const hasCandidateFacts = Boolean(
      interpretation?.candidateFacts &&
      Object.keys(interpretation.candidateFacts).length > 0
    );

    const hasVocabularyMatch = Boolean(
      release.vocabulary?.terms?.some((t: any) => {
        const termStr = (t.term || t.canonical || '').toLowerCase();
        if (termStr.length > 2 && (rawMessage.includes(termStr) || targetIntent?.toLowerCase().includes(termStr))) {
          return true;
        }
        if (Array.isArray(t.synonyms)) {
          return t.synonyms.some((s: string) => {
            const syn = String(s).toLowerCase();
            return syn.length > 2 && (rawMessage.includes(syn) || targetIntent?.toLowerCase().includes(syn));
          });
        }
        return false;
      }) ||
      Object.keys(release.vocabulary?.slotSynonyms || {}).some((synKey) => {
        const synList = release.vocabulary?.slotSynonyms?.[synKey] || [];
        return synList.some((s: string) => rawMessage.includes(s.toLowerCase()));
      })
    );

    const matchesDefaultTriggers = Boolean(
      defaultJourney &&
      (
        ((defaultJourney as any).triggerIntents || defaultJourney.metadata?.triggerIntents)?.some(
          (ti: string) => targetIntent?.toLowerCase().includes(ti.toLowerCase()) || rawMessage.includes(ti.toLowerCase())
        ) ||
        defaultJourney.goals?.some(
          (g: string) => targetIntent?.toLowerCase().includes(g.toLowerCase()) || rawMessage.includes(g.toLowerCase())
        )
      )
    );

    if (defaultJourney && (hasCandidateFacts || hasVocabularyMatch || matchesDefaultTriggers)) {
      return { status: 'resolved', journey: defaultJourney };
    }

    return {
      status: 'no_match',
      reason: `No matching journey found in pack '${release.manifest.packId}' for intent '${targetIntent || rawMessage}'`,
    };
  }
}
