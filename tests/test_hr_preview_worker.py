"""Supervisor lifecycle tests with disposable local children; no Google access."""
import asyncio
import fcntl
import importlib.util
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('hr_preview_worker', ROOT / 'apps/backend/app/services/hr_preview_worker.py')
worker_module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker_module)
HRPreviewWorker = worker_module.HRPreviewWorker


class WorkerTests(unittest.IsolatedAsyncioTestCase):
    async def test_disabled_does_not_spawn(self):
        worker = HRPreviewWorker()
        with patch.object(asyncio,'create_subprocess_exec',new_callable=AsyncMock) as spawn:
            await worker.start()
            await worker.stop()
            spawn.assert_not_called()

    async def test_settings_use_private_snapshot_directory(self):
        worker = HRPreviewWorker.from_settings(SimpleNamespace(HR_PREVIEW_SYNC_ENABLED=True,
            HR_PREVIEW_SNAPSHOT_PATH='/data/hr-preview/snapshot.json',STORAGE_PATH='/data'))
        self.assertTrue(worker.enabled)
        self.assertEqual(worker.data_dir,Path('/data/hr-preview'))

    async def test_sigterm_reaps_real_child_and_start_is_idempotent(self):
        with tempfile.TemporaryDirectory() as directory:
            script=Path(directory)/'worker.py'
            script.write_text('import time\nwhile True: time.sleep(1)\n')
            worker=HRPreviewWorker(enabled=True,script=script,data_dir=Path(directory),terminate_timeout=.3)
            try:
                await worker.start()
                task=worker._task
                await worker.start()
                self.assertIs(task,worker._task)
                for _ in range(100):
                    if worker._process is not None:
                        break
                    await asyncio.sleep(.01)
                child=worker._process
                self.assertIsNotNone(child)
                await asyncio.wait_for(worker.stop(),1)
                self.assertIsNotNone(child.returncode)
            finally:
                await worker.stop()

    async def test_sigkill_after_bounded_grace(self):
        with tempfile.TemporaryDirectory() as directory:
            marker=Path(directory)/'ready'
            script=Path(directory)/'worker.py'
            script.write_text('import signal,time\nfrom pathlib import Path\nsignal.signal(signal.SIGTERM,signal.SIG_IGN)\nPath('+repr(str(marker))+').write_text("ready")\nwhile True: time.sleep(1)\n')
            worker=HRPreviewWorker(enabled=True,script=script,data_dir=Path(directory),terminate_timeout=.05,kill_timeout=.3)
            try:
                await worker.start()
                for _ in range(100):
                    if marker.exists():
                        break
                    await asyncio.sleep(.01)
                self.assertTrue(marker.exists())
                child=worker._process
                await asyncio.wait_for(worker.stop(),1)
                self.assertEqual(child.returncode,-9)
            finally:
                await worker.stop()

    async def test_late_spawn_after_stop_is_killed(self):
        child=SimpleNamespace(returncode=None,kill=lambda: setattr(child,'returncode',-9),wait=AsyncMock(return_value=-9))
        async def delayed_spawn(*args,**kwargs):
            await asyncio.sleep(.03)
            return child
        worker=HRPreviewWorker(enabled=True,kill_timeout=.1)
        with patch.object(asyncio,'create_subprocess_exec',side_effect=delayed_spawn):
            await worker.start()
            await asyncio.sleep(.01)
            await worker.stop()
            await asyncio.sleep(.05)
        self.assertEqual(child.returncode,-9)

    async def test_single_lock_exit_waits_before_retry(self):
        child=SimpleNamespace(returncode=2,wait=AsyncMock(return_value=2))
        worker=HRPreviewWorker(enabled=True)
        async def pause(_seconds):
            worker._stop.set()
        worker._pause=AsyncMock(side_effect=pause)
        with patch.object(asyncio,'create_subprocess_exec',new=AsyncMock(return_value=child)):
            await worker.start()
            await asyncio.wait_for(worker._task,1)
        worker._pause.assert_awaited_once_with(60)
        await worker.stop()

    async def test_spawn_exception_text_is_not_logged(self):
        worker=HRPreviewWorker(enabled=True)
        async def pause(_seconds):
            worker._stop.set()
        worker._pause=AsyncMock(side_effect=pause)
        with patch.object(asyncio,'create_subprocess_exec',new=AsyncMock(side_effect=RuntimeError('private@example.test'))):
            with self.assertLogs(worker_module.logger,level='WARNING') as logs:
                await worker.start()
                await asyncio.wait_for(worker._task,1)
        self.assertNotIn('private@example.test',' '.join(logs.output))
        await worker.stop()


class CollectorLockTests(unittest.TestCase):
    def test_contender_does_not_truncate_owner_pid_or_read_sources(self):
        with tempfile.TemporaryDirectory() as directory:
            lock_path=Path(directory)/'sync.lock'
            lock_path.write_text('123456')
            with lock_path.open('a+') as lock:
                fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
                result=subprocess.run([sys.executable,str(ROOT/'scripts/hr_preview_sync.py'),'--watch','--data-dir',directory],
                                      stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=3)
            self.assertEqual(result.returncode,2)
            self.assertEqual(lock_path.read_text(),'123456')
            self.assertFalse((Path(directory)/'raw.json').exists())


if __name__=='__main__':
    unittest.main()
