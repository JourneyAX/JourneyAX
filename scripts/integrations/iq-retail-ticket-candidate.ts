import { ConnectorsSchema, connectorToolState } from '@journeyax/business-pack';
import { ClaimClassSchema } from '@journeyax/knowledge';
import { checkDictionary, JaxOntologyReleaseSchema, type DictionaryPart, type JaxOntologyRelease } from '@journeyax/jax-iq';

/** Apply a merchant-authored retail access contract to the existing draft. Other identity and staff rules stay intact. */
export function buildRetailTicketCandidate(input: { ontology: unknown; connectors: unknown; contract: { customerAccess: NonNullable<JaxOntologyRelease['customerAccess']>; part: DictionaryPart; sourceReads: Array<{ system: string; tool: string }> }; descriptors: Array<{ name: string; sideEffect: 'read'; summary?: string }> }) {
  const ontology = JaxOntologyReleaseSchema.parse(input.ontology) as JaxOntologyRelease;
  const connectors = ConnectorsSchema.parse(input.connectors);
  const { contract } = input;
  if (!ontology.retailCustomerIdentity) throw new Error('A registered retail identity is required.');
  for (const access of contract.customerAccess) {
    const existing = ontology.customerAccess?.find(row => row.thing === access.thing && JSON.stringify(row.roles) === JSON.stringify(access.roles));
    if (existing) {
      existing.facts = [...new Set([...existing.facts, ...access.facts])];
      existing.links = [...new Set([...existing.links, ...access.links])];
    } else (ontology.customerAccess ??= []).push(structuredClone(access));
  }
  for (const link of contract.part.links ?? []) if (!ontology.links.some(row => row.link === link.link)) ontology.links.push(link);
  for (const binding of contract.part.bindings ?? []) if (!ontology.bindings.some(row => row.bindingId === binding.bindingId)) ontology.bindings.push(binding);
  for (const read of contract.sourceReads) {
    const source = connectors.connectors.find(row => row.connectorId === read.system);
    if (!source || source.enabled === false || source.sample) throw new Error('A real source is required.');
    const existing = source.tools.find(tool => tool.name === read.tool);
    if (!existing) {
      const descriptor = input.descriptors.find(tool => tool.name === read.tool);
      if (!descriptor || descriptor.sideEffect !== 'read') throw new Error('The source read is not declared.');
      source.tools.push(descriptor);
    } else if (existing.sideEffect !== 'read') throw new Error('A customer read cannot permit a write.');
    connectors.policy = connectors.policy.filter(row => !(row.connectorId === read.system && row.tool === read.tool));
    // The staff path retains its own richer source reads. Mixing public and private views would create conflicting facts.
    connectors.policy.push({ connectorId: read.system, tool: read.tool, audience: 'shopper', groups: [], state: 'allow' }, { connectorId: read.system, tool: read.tool, audience: 'staff', groups: [], state: 'blocked' });
    if (connectorToolState(connectors, read.system, read.tool, { audience: 'shopper', groups: [] }).state !== 'allow') throw new Error('The scoped customer tool is not enabled.');
  }
  const checked = JaxOntologyReleaseSchema.parse(ontology) as JaxOntologyRelease;
  const errors = checkDictionary(checked, { connectors, knownClaimClasses: ClaimClassSchema.options }).filter(issue => issue.severity === 'error');
  if (errors.length) throw new Error(errors.map(issue => `${issue.path}: ${issue.message}`).join('\n'));
  return { jaxOntology: checked, connectors };
}
