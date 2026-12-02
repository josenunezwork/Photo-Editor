/** Dedicated vite-node configuration for checkGuardCensus.ts. Never load this in the product build. */
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import ts from 'typescript';
import { guardTraceKey } from './guardCensusProbe';

const instruments = new Map<string, RegExp>([
  ['src/lib/automation/generalImage/sceneModelBuilder.ts', /^(ensurePart|resolveFindQuery|confirmFindQuery|resolveSamBoxMask|groundPartQuery|isProtectedAliasMark|extraMarkClearsPeople)$/],
  ['src/lib/automation/generalImage/groundingConfirmation.ts', /^(confirmGroundingCandidates|confirmResolvedMatte|measureGroundingColour)$/],
  ['src/lib/automation/generalImage/overlayStrokeFootprint.ts', /^(completeOverlayStrokes|overlayStrokeFootprint)$/],
  ['src/lib/automation/generalImage/markCollarRepair.ts', /./],
  ['src/lib/automation/generalImage/layerProgramRepair.ts', /^(nextRepairWithContext|tryTouchUpStep|tryProtectRingStep)$/],
  ['src/automationRuntime/generalImage/layerProgramFlow.ts', /^(rendersIdenticallyAtKeepSize|measureCollarForTarget)$/],
  ['src/automationRuntime/generalImage/generalImageWorkerDeliveryGate.ts', /./],
  ['scripts/generalImageWorker/deliveryGate.ts', /^(prepare|evaluate|parseDeliveryGateOperation)$/],
  ['scripts/generalImageWorker/identityGate.ts', /^(evaluateIdentityGate|evaluatePersonSafety|evaluatePeopleWithSurroundings|estimateLocalSurroundingsExpected)$/],
  ['src/lib/automation/generalImage/sources/compete.ts', /^(leadsOnEveryAxis|finalistDisagreement|reviewFinalists|ask|rankPhysicalCandidates|renderCompetingSources|renderNext)$/],
  ['src/lib/automation/generalImage/sources/boundaryFlux.ts', /^(traceBoundaryFlux|scanFace|witnessError|measureBoundaryFlux|corroboratesBoundaryFlux|supportsRepair|edgeComponent|tangentStep)$/],
  ['src/automationRuntime/generalImage/generalImageProgramWorkerSources.ts', /^(workerRequestKey|memoizeWorkerSources|submit|forCompetition)$/],
  ['src/lib/automation/generalImage/reviewContract.ts', /^(buildCandidateContactSheet|buildCandidateRankPromptPayload|parseReviewModelResponse|reviewDefectArraySchema)$/],
  ['src/lib/automation/generalImage/perceptualBracket.ts', /./],
  ['src/lib/automation/agent/creativePartner/regions/subjectRecolor.ts', /^(hasBlockedFinish|diffuseFinishReference|restoreBlockedCoverage|bracketSwatch|prepareSubjectRecolor)$/],
  ['src/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement.ts', /^(selectSubjectCutoutEdge|edgeAlphaAt)$/],
  ['src/lib/automation/agent/creativePartner/taste/tasteExperiment.ts', /^(tasteProbesInSlotOrderV1|createTasteExperimentV1|refineTasteExperimentV1|eligibleTasteCoordinatesV1)$/],
  ['src/lib/automation/agent/creativePartner/steeringPhrases.ts', /^(readComparativeSteeringV1|bisectSteeringIntervalV1)$/],
  ['src/lib/automation/agent/creativePartner/askSpotlight.ts', /./],
  ['src/lib/automation/agent/creativePartner/intentCompiler.ts', /^(steerComparativeDraft|eligible)$/],
  ['src/lib/automation/generalImage/photoPhysicsProfile.ts', /^(computePhotoPhysicsProfile|photoGradientTolerance)$/],
  ['src/lib/automation/generalImage/nativeRoiExecution.ts', /^(canExecuteNativeRoi|retainNativeRoi|replayNativeRoi)$/],
  ['src/lib/automation/generalImage/neutralOverlayGrounding.ts', /^(detectNeutralOverlayStrokes|measureNeutralOverlay)$/],
  ['src/lib/automation/generalImage/sources/railExtrusion.ts', /^(fitRailExtrusion|fillNativeRailExtrusion)$/],
  ['src/lib/automation/generalImage/sources/silhouetteFacetPartition.ts', /^(fitSilhouetteFacet|partitionSilhouetteFacets)$/],
  ['src/lib/automation/generalImage/sources/assetSource.ts', /^(executeMarkReplaceSandwich)$/],
  ['src/lib/automation/generalImage/blendSpec.ts', /^(parseBlendSpec)$/],
  ['src/lib/automation/generalImage/screenedPoissonBlend.ts', /^(screenedPoissonBlend)$/],
  ['src/lib/automation/generalImage/matteEdge.ts', /^(decontaminateMatteRim)$/],
  ['src/lib/automation/generalImage/detailTransfer.ts', /^(applyExteriorRingGrain)$/],
  ['src/lib/automation/generalImage/damageDetectors.ts', /^(detectDamage|buildDamageSourceExclusion)$/],
  ['src/lib/automation/generalImage/surgicalRepair.ts', /^(repairSurgicalDamage|validatePaidSurgicalRepair|boundedRepairDelta)$/],
  ['src/lib/marketplace/qualification.ts', /^(markInkOverlapsProduct)$/],
  ['scripts/catalogue/cohortGhostSuppression.ts', /^(suppressCatalogueInkGhosts|liftCatalogueShadowCloud)$/],
  ['scripts/catalogue/shopReadyRubric.ts', /^(shopReadyRubric|catalogueWriteScope)$/],
  ['scripts/generalImageWorker/compositeQuality.ts', /^(inspectCompositeQualityWithMetrics)$/],
  ['scripts/generalImageWorker/generativeDetailRestoration.ts', /^(restoreGenerativeDetail|applyGenerativeRingGrain)$/],
]);

function ownerName(node: ts.Node): string | undefined {
  if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) return node.name?.getText();
  if (ts.isArrowFunction(node) && ts.isVariableDeclaration(node.parent)) return node.parent.name.getText();
  return undefined;
}

function instrument(): Plugin {
  return {
    name: 'offline-engine-guard-census',
    enforce: 'pre',
    transform(source, id) {
      const file = id.replaceAll('\\', '/').split('/').slice(-8).join('/');
      const relative = [...instruments.keys()].find(path => file.endsWith('/' + path) || file === path);
      if (!relative) return null;
      const selection = instruments.get(relative)!;
      const isRepairFlow = relative.endsWith('/layerProgramFlow.ts');
      const isCollar = relative.endsWith('/markCollarRepair.ts');
      const parsed = ts.createSourceFile(id, source, ts.ScriptTarget.Latest, true);
      const descriptors: { id: string; predicate: string }[] = [];
      const positions: { readonly at: number; readonly text: string }[] = [];
      function walk(node: ts.Node, owner = '') {
        const name = ownerName(node) ?? owner;
        if (process.env.ENGINE_GUARD_RECONSTRUCT_ZERO_HIT === '1' && isCollar
          && ts.isFunctionDeclaration(node) && node.name?.text === 'measureMarkCollar' && node.body) {
          positions.push({ at: node.body.getStart(parsed) + 1, text: 'return null;' });
        }
        const expression = ts.isIfStatement(node) ? node.expression : ts.isConditionalExpression(node) ? node.condition : null;
        if (expression && (selection.test(name) || (isRepairFlow
          && expression.getText(parsed).includes('rendersIdenticallyAtKeepSize(')))) {
          const start = expression.getStart(parsed);
          const end = expression.getEnd();
          const { line, character } = parsed.getLineAndCharacterOfPosition(start);
          const descriptor = { id: `${relative}:${line + 1}:${character + 1}:${name}`,
            predicate: expression.getText(parsed).replace(/\s+/g, ' ') };
          positions.push({ at: start, text: `__engineGuardProbe(${descriptors.length},(` }, { at: end, text: '))' });
          descriptors.push(descriptor);
        }
        ts.forEachChild(node, child => walk(child, name));
      }
      walk(parsed);
      if (!descriptors.length) return null;
      let result = source;
      for (const { at, text } of positions.sort((left, right) => right.at - left.at)) {
        result = result.slice(0, at) + text + result.slice(at);
      }
      // Convert only the observation to bool so the transformed expression retains its exact value.
      const prefix = `const __engineGuardDescriptors = ${JSON.stringify(descriptors)};\n`
        + `const __engineGuardHook = () => (globalThis as unknown as Record<symbol, ((d: unknown, value?: boolean) => void) | undefined>)[Symbol.for(${JSON.stringify(guardTraceKey)})];\n`
        + 'for (const descriptor of __engineGuardDescriptors) __engineGuardHook()?.(descriptor);\n'
        + 'const __engineGuardProbe = <T>(index: number, value: T): T => { __engineGuardHook()?.(__engineGuardDescriptors[index], Boolean(value)); return value; };\n';
      return { code: prefix + result };
    },
  };
}

export default defineConfig({ envDir: false, resolve: { alias: { '@': resolve('src') } }, plugins: [instrument()] });
