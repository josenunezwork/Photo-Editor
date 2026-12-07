# Notification scope and ending audit

Every published EditorNotification now requires a subject and an ending. There is one publisher, CanvasView.showToast; appendActiveNotification and appendNotificationHistory are the only live/history append operations. Tone controls appearance and announcement urgency, not persistence.

## Classification rules

- **Operation outcome:** all showToast calls in the inventory below except the explicit exceptions are receipts, refusals, errors, or one-time guidance for an attempted operation. They use operationNotificationPolicy: the callback's captured document id (including null for an empty workspace), timed for 4.2 seconds on success, 5.2 seconds for information, and 8 seconds for errors. A library/clipboard/provider-unavailable refusal reports the attempt; it does not claim a continuing condition. The history retains every session occurrence until the person clears it; there is no implicit entry limit that can discard overflow.
- **Document installation outcome:** useDocumentLifecycle's adapter explicitly binds open, new, and switch feedback to the document installed at publication. A success from opening a new tab must not inherit the initiating tab's id. Other canvas callbacks retain the initiating document binding across an asynchronous continuation.
- **Condition:** showInlineTextToast and inlineTextToastRef.current use inline-text-draft or inline-text-locked-draft. Annotation and pixel-provenance placement use annotation-placement and pixel-provenance-placement. useNotificationLifetimes observes those states and withdraws only the matching document's condition. They have no timer.
- **Recovery condition:** the autosave-protection notice reads the active tab's recovery status, binds to that document, and is withdrawn when the observer reads protected. A changed failure replaces the live condition while retaining each occurrence in history. A worse status in an inactive tab cannot mask active-tab transitions.
- **Until dismissed:** both geometryEditRecoveryRequiredMessage calls describe a terminal integrity quarantine without a clearing path in this session. They explicitly bind to beforeDocument.id and remain until dismissed, subject to the two-card cap.
- **Recovery cleanup / restore batch:** these are timed outcomes of a completed attempt, with retry retained in history while its document is active. They are distinct from the observed crash-protection condition.

Clearing notification history also clears the live queue. Other retirement, dismissal, expiration, document switching, grouping, and overflow do not remove history occurrences. History actions are available only for their own active document; a withdrawn condition's action is retired too.

## Exhaustive editor-notice call inventory

AST scan of non-test TypeScript under src: **561 calls**. Line numbers refer to this change. The table classifies every listed call by the rules above; calls through ports retain the publisher's policy, and inline-text forwarding preserves the named condition.

| Source | Calls | Lines |
| --- | ---: | --- |
| src/lib/automation/recipe/runtime.ts | 1 | 603 |
| src/ui/canvas/CanvasView.tsx | 115 | 2180, 2186, 2195, 5012, 5031, 5043, 5112, 5124, 5150, 5167, 5174, 5180, 5266, 5279, 5283, 5320, 5350, 5736, 5747, 6900, 6906, 6908, 6916, 6929, 6942, 6953, 7000, 7002, 7176, 7181, 7204, 7233, 7239, 7289, 7787, 7792, 7799, 7808, 7816, 7840, 7847, 7890, 7903, 7917, 7922, 8026, 8034, 8050, 8057, 8074, 8086, 8119, 8134, 8139, 8166, 8182, 8192, 8219, 8229, 8235, 8252, 8273, 8279, 8286, 8290, 8294, 8316, 8322, 8328, 8333, 8389, 8476, 8481, 8491, 8497, 8546, 8575, 8580, 8638, 8642, 8653, 8661, 8677, 8694, 8698, 8716, 8768, 8779, 8784, 8916, 8926, 8936, 8940, 9218, 9226, 9231, 9333, 9336, 9349, 9351, 10932, 10936, 10952, 10954, 10958, 10964, 10976, 10980, 10983, 10984, 11004, 11014, 11017, 11023, 11026 |
| src/ui/canvas/hooks/compositeExportActions.ts | 6 | 114, 159, 191, 197, 358, 360 |
| src/ui/canvas/hooks/useCanvasInteraction.ts | 28 | 704, 719, 1360, 2078, 2089, 2123, 2140, 2311, 2320, 2332, 2345, 2354, 2367, 2389, 2393, 2426, 2447, 2467, 3599, 3615, 3638, 3734, 3783, 3791, 4324, 4609, 4691, 4967 |
| src/ui/canvas/hooks/useCompositeExport.ts | 1 | 77 |
| src/ui/canvas/hooks/useCropPreviewEntry.ts | 5 | 102, 149, 150, 153, 158 |
| src/ui/canvas/hooks/useDocumentIO.ts | 59 | 420, 423, 584, 609, 693, 871, 965, 1090, 1092, 1122, 1146, 1169, 1216, 1458, 1463, 1472, 1477, 1497, 1590, 1618, 1649, 2097, 2105, 2113, 2143, 2153, 2231, 2319, 2340, 2364, 2378, 2419, 2496, 2535, 2544, 2653, 2735, 2783, 2951, 2988, 3004, 3152, 3173, 3296, 3309, 3319, 3331, 3334, 3395, 3419, 3427, 3432, 3449, 3497, 3530, 3559, 4044, 4054, 4059 |
| src/ui/canvas/hooks/useLayerMergeActions.ts | 11 | 297, 331, 345, 375, 399, 442, 472, 492, 513, 572, 578 |
| src/ui/canvas/overlay/PerfHud.tsx | 2 | 145, 149 |
| src/ui/creativeStudio/CreativeStudioRoot.tsx | 1 | 393 |
| src/ui/dialogs/ColorRangeDialogHost.tsx | 3 | 225, 232, 261 |
| src/ui/hub/HubSamplePhotos.tsx | 1 | 55 |
| src/ui/hub/ProjectsSection.tsx | 8 | 219, 309, 330, 376, 383, 404, 432, 439 |
| src/ui/layout/MenuBar.tsx | 90 | 439, 1384, 1391, 1393, 1402, 1409, 1411, 1419, 1426, 1428, 1437, 1442, 1444, 1452, 1464, 1467, 1474, 1484, 1491, 1498, 1505, 1507, 1515, 1517, 1526, 1531, 1533, 1539, 1545, 1550, 1552, 1559, 1564, 1566, 1572, 1575, 1582, 1587, 1589, 1596, 1601, 1603, 1610, 1614, 1620, 1625, 1631, 1636, 1640, 1647, 1652, 1654, 1661, 1668, 1670, 1683, 1688, 1698, 1743, 1745, 1752, 1754, 1761, 1764, 1773, 1782, 1784, 1792, 1797, 1799, 1847, 1861, 1863, 1886, 1888, 1912, 1942, 1953, 2090, 3063, 3065, 3104, 3106, 3177, 3179, 3779, 3788, 3795, 3800, 4180 |
| src/ui/layout/ToolOptionsBar.tsx | 13 | 242, 244, 258, 261, 276, 2007, 2018, 2027, 2031, 2037, 2039, 2048, 2054 |
| src/ui/layout/usePanelNavigation.ts | 1 | 48 |
| src/ui/panels/AutomationPanel.tsx | 109 | 728, 742, 748, 763, 786, 788, 803, 826, 828, 844, 849, 865, 870, 882, 905, 907, 982, 988, 1038, 1044, 1106, 1112, 1126, 1128, 1144, 1158, 1167, 1175, 1181, 1187, 1193, 1199, 1205, 1214, 1219, 1228, 1233, 1240, 1257, 1263, 1274, 1279, 1284, 1295, 1304, 1313, 1322, 1329, 1338, 1343, 1352, 1363, 1380, 1391, 1461, 1468, 1479, 1488, 1504, 1517, 1528, 1541, 1556, 1565, 1580, 1593, 1601, 1608, 1619, 1645, 1653, 1669, 1682, 1688, 1737, 1738, 1743, 1744, 1749, 1750, 1756, 1760, 1761, 1778, 1794, 1809, 1826, 1836, 1848, 1859, 1870, 1871, 1888, 1900, 1908, 1914, 1924, 1933, 1938, 1942, 1950, 1951, 1959, 1966, 1978, 1990, 2000, 2008, 2021 |
| src/ui/panels/ColorPanel.tsx | 32 | 253, 257, 272, 274, 282, 288, 290, 297, 299, 306, 308, 326, 329, 337, 339, 346, 348, 358, 375, 377, 384, 386, 393, 395, 402, 404, 413, 432, 439, 445, 451, 457 |
| src/ui/panels/HistoryPanel.tsx | 8 | 731, 744, 765, 786, 804, 910, 930, 932 |
| src/ui/panels/LayersPanel.tsx | 9 | 1655, 1664, 1677, 1679, 1838, 1845, 1847, 1855, 1857 |
| src/ui/panels/NavigatorPanel.tsx | 3 | 335, 344, 346 |
| src/ui/panels/ProjectPanel.tsx | 11 | 203, 233, 235, 260, 263, 275, 280, 291, 299, 320, 340 |
| src/ui/panels/PropertiesPanel.tsx | 8 | 459, 461, 1678, 1680, 2253, 2314, 2342, 2344 |
| src/ui/panels/ScopesPanel.tsx | 2 | 150, 154 |
| src/ui/projects/CullMode.tsx | 1 | 389 |
| src/ui/projects/ProjectCard.tsx | 2 | 101, 104 |
| src/ui/projects/ProjectDetail.tsx | 31 | 400, 524, 722, 731, 763, 767, 807, 816, 828, 843, 872, 880, 887, 957, 962, 982, 1063, 1095, 1101, 1125, 1161, 1168, 1175, 1193, 1203, 1214, 1223, 1231, 1258, 1431, 2380 |

## notify and push names outside this surface

- subjectSelection.ts, useSubjectSelectionCommand.ts, and subjectSelectionCanvas.ts forward attempted-operation refusals through the canvas showToast adapter: document-bound, timed information.
- projectImportResultModel.ts invokes a supplied presentation callback; its callers in ProjectsSection and ProjectDetail appear in the inventory.
- assignmentCoordinator, creativePartnerCanvasHost, creativePartnerContextHost, and creativePartnerDemonstrationAdapter use host.notify for typed workflow events, not editor notices.
- automationJobCoordinatorStore, shiftWindow, agentReviewInboxChannel, providerStageComposition, creativePartnerPhotoStatistics, and generalImageSessionSetup use notify for local subscriber invalidation, not cards or notification history.
- editorStore cursorNotificationErrors.push collects subscriber exceptions for transaction handling; it does not publish a notice. No other notification push surface exists under src.

**Unclassified editor-notice call sites: none.** This audit does not reclassify diagnostic-ring entries or inline panels as canvas notices.
