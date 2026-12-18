import importlib.util,io,json,tarfile,tempfile,types,unittest,hashlib,sys,contextlib,zipfile
from unittest.mock import patch
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'tools'))

def fixture_registry(root):
 registry=root/'maintenance/registry';registry.mkdir(parents=True,exist_ok=True)
 (registry/'components.json').write_text(json.dumps({'components':[{'id':'client','source_root':'src/flutter'}]}),encoding='utf-8')
 return registry

def load(name):
 spec=importlib.util.spec_from_file_location(name,ROOT/'tools'/(name+'.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m

class CredentialBoundaryTests(unittest.TestCase):
 def test_detects_literal_credential_without_returning_value(self):
  m=load('repo_check');value=''.join(('Auth','092834','Pass'));hits=m.secret_findings('password = "'+value+'"');self.assertTrue(hits);self.assertNotIn(value,json.dumps(hits))
 def test_private_key_header_and_public_placeholders(self):
  m=load('repo_check');self.assertTrue(m.secret_findings('-----BEGIN '+'PRIVATE KEY-----'));self.assertFalse(m.secret_findings('password = "<OS_SECRET_STORE>"'))

class FrozenSourceTests(unittest.TestCase):
 def test_freeze_preserves_generated_models_but_excludes_build_cache(self):
  m=load('release')
  with tempfile.TemporaryDirectory() as temp:
   m.ROOT=Path(temp);fixture_registry(m.ROOT);base=m.ROOT/'src/flutter';(base/'lib').mkdir(parents=True);(base/'build').mkdir();(base/'lib/model.g.dart').write_text('model\n');(base/'build/temp.dart').write_text('cache');(base/'editor.iml').write_text('IDE');(base/'lib/GeneratedPluginRegistrant.java').write_text('generated')
   result=m.snapshot('client');self.assertEqual(list(result['files']),['src/flutter/lib/model.g.dart'])
 def test_freeze_is_portable_across_crlf_checkout(self):
  m=load('release')
  with tempfile.TemporaryDirectory() as temp:
   m.ROOT=Path(temp);fixture_registry(m.ROOT);base=m.ROOT/'src/flutter';base.mkdir(parents=True);p=base/'pubspec.yaml';p.write_bytes(b'name: a\r\n');one=m.snapshot('client');p.write_bytes(b'name: a\n');two=m.snapshot('client');self.assertEqual(one['tree_sha256'],two['tree_sha256']);self.assertNotEqual(one['raw_files'],two['raw_files'])

 def test_activating_new_snapshot_preserves_old_manifest(self):
  m=load('release')
  with tempfile.TemporaryDirectory() as temp:
   m.ROOT=Path(temp).resolve();base=m.ROOT/'src/flutter';base.mkdir(parents=True);(base/'pubspec.yaml').write_text('name: fixture\n');registry=fixture_registry(m.ROOT);old=registry/'source-client-old.json';old.write_text('{"historical":true}');before=old.read_bytes();(registry/'active-sources.json').write_text(json.dumps({'client':'maintenance/registry/source-client-old.json'}));new=registry/'source-client-new.json'
   with patch.object(sys,'argv',['release.py','snapshot','--component','client','--output',str(new),'--activate']),contextlib.redirect_stdout(io.StringIO()):m.main()
   self.assertEqual(old.read_bytes(),before);self.assertEqual(json.loads((registry/'active-sources.json').read_text())['client'],'maintenance/registry/source-client-new.json');self.assertTrue(new.exists())

class OfflineBundleTests(unittest.TestCase):
 def test_roundtrip_keeps_historical_artifacts_and_eda_runtime_at_registered_paths(self):
  bundle=load('offline_bundle')
  with tempfile.TemporaryDirectory() as temp:
   base=Path(temp);bundle.ROOT=base/'source';archive=base/'payload.tar'
   paths=(
    'clients/android/releases/1.0.1/old.apk',
    'clients/linux/releases/1.0.1/old.tar.gz',
    'clients/windows/releases/1.0.1/old.zip',
    'server/releases/2026-10-18/addons.zip',
    'plugins/jlc-eda/releases/3.1.1/plugin.eext',
    'plugins/jlc-eda/bridge/runtime/node.exe',
    'releases/history/1.4.10+36/current.apk',
   )
   for name in paths:
    path=bundle.ROOT/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(name.encode())
   self.assertEqual(bundle.export_bundle(archive)['files'],len(paths))
   bundle.ROOT=base/'target'
   self.assertEqual(bundle.import_bundle(archive)['verified_files'],len(paths))
   for name in paths:
    self.assertEqual((bundle.ROOT/name).read_bytes(),name.encode())

 def test_legacy_client_payload_restores_under_new_source_root(self):
  m=load('offline_bundle')
  with tempfile.TemporaryDirectory() as temp:
   base=Path(temp);m.ROOT=base/'target';m.ROOT.mkdir();archive=base/'legacy.tar'
   old_name='clients/app/android/app/libs/fixture.aar';data=b'synthetic sdk'
   manifest={'format':1,'files':{old_name:{'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()}}}
   with tarfile.open(archive,'w') as bundle:
    for name,content in [(old_name,data),('LC_ELC_PAYLOAD_MANIFEST.json',json.dumps(manifest).encode())]:
     entry=tarfile.TarInfo(name);entry.size=len(content);bundle.addfile(entry,io.BytesIO(content))
   archive.with_name(archive.name+'.sha256').write_text(m.digest(archive)+'  legacy.tar\n')
   self.assertEqual(m.import_bundle(archive)['verified_files'],1)
   self.assertEqual((m.ROOT/'src/flutter/android/app/libs/fixture.aar').read_bytes(),data)
   self.assertFalse((m.ROOT/'clients').exists())

 def test_roundtrip_is_verified_and_conflicting_file_is_not_overwritten(self):
  m=load('offline_bundle')
  with tempfile.TemporaryDirectory() as temp:
   base=Path(temp);m.ROOT=base/'source';p=m.ROOT/'dependencies/fixture.txt';p.parent.mkdir(parents=True);p.write_text('payload');private=m.ROOT/'dependencies/signing.keystore';private.write_text('synthetic fixture');archive=base/'payload.tar';m.export_bundle(archive)
   with tarfile.open(archive) as tf:self.assertNotIn('dependencies/signing.keystore',tf.getnames())
   m.ROOT=base/'target';m.ROOT.mkdir();self.assertEqual(m.import_bundle(archive)['verified_files'],1);q=m.ROOT/'dependencies/fixture.txt';self.assertEqual(q.read_text(),'payload');q.write_text('changed')
   with self.assertRaises(ValueError):m.import_bundle(archive)
   self.assertEqual(q.read_text(),'changed')
 def test_path_traversal_is_rejected_even_with_matching_archive_hash(self):
  m=load('offline_bundle')
  with tempfile.TemporaryDirectory() as temp:
   base=Path(temp);m.ROOT=base/'target';m.ROOT.mkdir();archive=base/'bad.tar';name='dependencies/../../escape.txt';data=b'synthetic';manifest={'format':1,'files':{name:{'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()}}}
   with tarfile.open(archive,'w') as tf:
    for n,b in [(name,data),('LC_ELC_PAYLOAD_MANIFEST.json',json.dumps(manifest).encode())]:
     item=tarfile.TarInfo(n);item.size=len(b);tf.addfile(item,io.BytesIO(b))
   archive.with_name(archive.name+'.sha256').write_text(m.digest(archive)+'  bad.tar\n')
   with self.assertRaises(ValueError):m.import_bundle(archive)
   self.assertFalse((base/'escape.txt').exists())

class BuildPlanTests(unittest.TestCase):
 def test_dry_plan_uses_root_not_current_working_directory_and_checks_locked_dependencies(self):
  m=load('build_client');a=types.SimpleNamespace(platform='android',flutter=None,pub_cache=None,online=False,test=True,test_only=False,server='http://example.invalid',database='Example');host,flutter,cache,commands=m.plan(a);self.assertTrue(flutter.is_relative_to(m.ROOT));self.assertIn('--enforce-lockfile',commands[0]);self.assertIn('--offline',commands[0]);self.assertEqual(commands[1][1:3],['test','--no-pub']);self.assertEqual(commands[-1][1:3],['build','apk'])

 def test_linux_native_build_accepts_explicit_pdfium_and_pkg_config(self):
  m=load('build_client');out=io.StringIO()
  with patch.object(sys,'argv',['build_client.py','--platform','linux','--pdfium-dir','/opt/lc/pdfium','--pkg-config-path','/opt/lc/pkgconfig','--dry-run']),contextlib.redirect_stdout(out):m.main()
  plan=json.loads(out.getvalue());self.assertEqual(plan['source'],'src/flutter');self.assertEqual(plan['linux_pdfium_dir'].replace('\\','/'),'/opt/lc/pdfium');self.assertEqual(plan['pkg_config_path'],'/opt/lc/pkgconfig');self.assertEqual(plan['commands'][-1][1:3],['build','linux'])

class ReleaseCollectionTests(unittest.TestCase):
 def test_archive_and_restore_current_without_old_build_directories(self):
  collector=load('collect_current_releases')
  with tempfile.TemporaryDirectory() as temp:
   base=Path(temp).resolve()
   collector.ROOT=base
   collector.DESTINATION=base/'releases/current'
   collector.CLIENT_RECORD=base/'client.json'
   collector.EDA_RECORD=base/'eda.json'
   (base/'.git').mkdir()
   collector.DESTINATION.mkdir(parents=True)
   specs={'windows':'desktop.zip','android':'mobile.apk','linux':'linux.tar.gz'}
   releases={}
   for platform,filename in specs.items():
    current=collector.DESTINATION/filename
    current.write_bytes(filename.encode())
    releases[platform]={'filename':filename,'release_id':f'{platform}-fixture','size':current.stat().st_size,'sha256':collector.sha256(current)}
   collector.CLIENT_RECORD.write_text(json.dumps({'version':'1.4.10+36','releases':releases}))
   extension=collector.DESTINATION/'extension.eext'
   extension.write_bytes(b'extension')
   collector.EDA_RECORD.write_text(json.dumps({'file':'plugins/jlc-eda/releases/4.6.0/extension.eext',
    'version':'4.6.0','bytes':extension.stat().st_size,'sha256':collector.sha256(extension)}))
   items=[item for item in collector.release_items() if not item[1].endswith('-bundle.zip')]
   with patch.object(collector,'release_items',return_value=items),contextlib.redirect_stdout(io.StringIO()):
    collector.collect(archive_current=True)
    collector.DESTINATION=base/'releases/restore-test'
    collector.collect()
   for version,filename,size,expected,_ in items:
    self.assertTrue(collector.matches(base/'releases/history'/version/filename,size,expected))
    self.assertTrue(collector.matches(collector.DESTINATION/filename,size,expected))

class ClientPackageTests(unittest.TestCase):
 def test_package_keeps_bundle_at_archive_root_and_records_source_manifest(self):
  m=load('package_client_release')
  with tempfile.TemporaryDirectory() as temp:
   base=Path(temp).resolve();m.ROOT=base;registry=base/'maintenance/registry';registry.mkdir(parents=True)
   manifest=registry/'source-client-fixture.json';manifest.write_text(json.dumps({'component':'client','tree_sha256':'a'*64}),encoding='utf-8')
   build=base/'local/build/windows/bundle';build.mkdir(parents=True);(build/'lab_inventory_client.exe').write_bytes(b'fixture exe');(build/'data').mkdir();(build/'data/asset.txt').write_text('asset')
   record=m.pack('windows',build,'1.2.3+4',manifest,base/'local/staging/client/1.2.3+4/windows')
   self.assertEqual(record['source_manifest'],'maintenance/registry/source-client-fixture.json')
   with zipfile.ZipFile(base/'local/staging/client/1.2.3+4/windows/LC_ELC-Windows-1.2.3+4-x64.zip') as archive:self.assertEqual(sorted(archive.namelist()),['data/asset.txt','lab_inventory_client.exe'])

class ServerPackageTests(unittest.TestCase):
 def test_overlay_uses_frozen_sources_and_preserves_installer_layout(self):
  package=load('prepare_server_package')
  with tempfile.TemporaryDirectory() as temp:
   root=Path(temp).resolve()
   registry=fixture_registry(root)
   (registry/'components.json').write_text(json.dumps({'components':[
    {'id':'odoo','source_root':'src/odoo/addons'},
    {'id':'server-ops','source_root':'deploy/ubuntu22.04'},
   ]}),encoding='utf-8')
   files={}
   for name in ('src/odoo/addons/lab_team_web/__manifest__.py',
                'deploy/ubuntu22.04/install_offline.sh','deploy/ubuntu22.04/upgrade_modules.sh',
                'deploy/ubuntu22.04/odoo_backup.py','deploy/ubuntu22.04/crawler/requirements.txt'):
    path=root/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(name.encode())
    files[name]=hashlib.sha256(name.encode()).hexdigest()
   manifest=registry/'server.json'
   manifest.write_text(json.dumps({'component':'server','tree_sha256':'fixture','files':files}),encoding='utf-8')
   output=root/'local/staging/server'
   result=package.assemble(manifest,output,root)
   self.assertEqual(len(result['files']),5)
   self.assertTrue((output/'odoo_addons/lab_team_web/__manifest__.py').is_file())
   self.assertTrue((output/'install_offline.sh').is_file())
   with self.assertRaises(ValueError):package.assemble(manifest,output,root)
   (root/'deploy/ubuntu22.04/install_offline.sh').write_bytes(b'drift')
   failed=root/'local/staging/changed'
   with self.assertRaises(ValueError):package.assemble(manifest,failed,root)
   self.assertFalse(failed.exists())

if __name__=='__main__':unittest.main()
