import base64
import io
import json
import unittest
from unittest.mock import patch

import bootstrap


class ExperimentInputTests(unittest.TestCase):
    def experiment(self, program, *, assets=(), **fields):
        source = self.asset("source", "source", [255, 255, 255])
        request = dict(program=program, assets=[source, *assets], **fields)
        with patch("sys.stdin", io.StringIO(json.dumps(request))):
            return bootstrap.main()

    @staticmethod
    def asset(asset_id, role, alpha):
        return {
            "id": asset_id, "role": role, "width": 3, "height": 1,
            "rgbaBase64": base64.b64encode(bytes(v for a in alpha for v in (0, 0, 0, a))).decode(),
        }

    def test_program_can_index_all_default_keys_on_an_unrestricted_task(self):
        program = """def edit(images, context):
    source = images[context['sourceAssetId']]
    mask = images['mask']
    clean = images['verified_clean_mask']
    boxes = context['openFindingBoxes']
    assert mask.shape == clean.shape == source.shape
    assert not mask.flags.writeable and not clean.flags.writeable
    assert boxes == ()
    assert (mask[..., 3] == 255).all() and (clean == 0).all()
    return dict(pixels=source.copy(), summary='ok', measurements={})
"""
        self.assertEqual(self.experiment(program)["kind"], "candidate")

    def test_program_reads_effective_alpha_and_supplied_finding_data(self):
        program = """def edit(images, context):
    assert images['mask'][0, :, 3].tolist() == [0, 83, 255]
    assert images['finding_mask'][0, :, 3].tolist() == [0, 83, 0]
    assert images['verified_clean_mask'][0, :, 3].tolist() == [0, 0, 255]
    assert context['openFindingBoxes'][0]['origin'] == 'inherited'
    return dict(kind='observation', summary='ok', measurements={})
"""
        permitted = self.asset("effective-region", "mask", [0, 83, 255])
        finding = dict(x=1, y=0, width=1, height=1, severity="major", category="other", origin="inherited")
        clean = dict(x=2, y=0, width=1, height=1)
        result = self.experiment(program, assets=[permitted], openFindingBoxes=[finding], verifiedCleanBoxes=[clean])
        self.assertEqual(result["kind"], "observation", result)

    def test_execution_reports_unavailable_attribute_without_exception_text(self):
        program = """def edit(images, context):
    raise AttributeError('private attribute details')
"""
        self.assertEqual(self.experiment(program), {
            "kind": "refused",
            "diagnostic": {
                "stage": "execute", "code": "attribute-unavailable",
                "exceptionClass": "AttributeError", "programLine": 2,
            },
        })


if __name__ == "__main__":
    unittest.main()
