import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


class MeowXVersions(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        for name in ('check-meowx-versions.py', 'meowx-versions.json'):
            shutil.copy(Path(__file__).with_name(name), self.root)
        self.lock = self.root / 'meowx-versions.json'

    def check_source(self, contents, suffix, *args):
        source = self.root / ('packages' + suffix)
        source.write_text(contents)
        return subprocess.run([sys.executable, self.root / 'check-meowx-versions.py', source, *args], capture_output=True).returncode

    def test_build_pins_only_required_packages_and_rejects_later_drift(self):
        packages = {'meowx': '0.4.10-r1', 'meowx-core': '0.7.0-r1', 'luci-app-meowx': '0.4.10-r1', 'luci-i18n-meowx-zh-cn': '26.363.41973~826d7b0'}
        feed = {'architecture': 'x86_64', 'packages': dict(packages, extra='1-r1')}
        self.assertEqual(self.check_source(json.dumps(feed), '.json', '--pin'), 0)
        self.assertEqual(json.loads(self.lock.read_text()), packages)
        manifest = ''.join(f'{name} - {version}\n' for name, version in packages.items())
        self.assertEqual(self.check_source(manifest, '.manifest'), 0)
        self.assertNotEqual(self.check_source(manifest.replace('0.7.0-r1', '0.7.1-r1'), '.manifest'), 0)

    def test_bad_feed_never_replaces_the_build_lock(self):
        original = self.lock.read_bytes()
        packages = json.loads(original)
        for arch, values in [('aarch64', packages), ('x86_64', {}), ('x86_64', dict(packages, meowx=''))]:
            with self.subTest(arch=arch, values=values):
                feed = json.dumps({'architecture': arch, 'packages': values})
                self.assertNotEqual(self.check_source(feed, '.json', '--pin'), 0)
                self.assertEqual(self.lock.read_bytes(), original)

    def test_vendor_feed_accepts_pinned_versions_and_rejects_stale_core(self):
        packages = json.loads(self.lock.read_text())
        self.assertEqual(self.check_source(json.dumps({'architecture': 'x86_64', 'packages': packages}), '.json'), 0)
        packages['meowx-core'] = '0.3.9-r1'
        self.assertNotEqual(self.check_source(json.dumps({'architecture': 'x86_64', 'packages': packages}), '.json'), 0)

    def test_manifest_rejects_missing_plugin_after_successful_package_install(self):
        packages = json.loads(self.lock.read_text())
        manifest = ''.join(f'{name} - {version}\n' for name, version in packages.items())
        self.assertEqual(self.check_source(manifest, '.manifest'), 0)
        self.assertNotEqual(self.check_source(manifest.replace('luci-app-meowx - ', 'other - '), '.manifest'), 0)


if __name__ == '__main__':
    unittest.main()
