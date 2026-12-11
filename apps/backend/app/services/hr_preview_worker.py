"""Bounded lifecycle for the optional, read-only HR snapshot collector.

The collector owns its filesystem lock and atomic snapshots. This supervisor
does not load personal records, credentials, or child output into application logs.
"""
from __future__ import annotations

import asyncio
import logging
import sys
from pathlib import Path

logger = logging.getLogger(__name__)
SCRIPT_PATH = Path(__file__).resolve().parents[4] / 'scripts/hr_preview_sync.py'


class HRPreviewWorker:
    def __init__(self, *, enabled: bool = False, data_dir: Path = Path('/data/hr-preview'),
                 script: Path = SCRIPT_PATH, interval: int = 300,
                 terminate_timeout: float = 5.0, kill_timeout: float = 1.0):
        self.enabled = enabled
        self.data_dir = Path(data_dir)
        self.script = Path(script)
        self.interval = max(60, interval)
        self.terminate_timeout = terminate_timeout
        self.kill_timeout = kill_timeout
        self._stop = asyncio.Event()
        self._task = None
        self._process = None
        self._spawn_task = None
        self._shutdown_lock = asyncio.Lock()
        self._generation = 0

    @classmethod
    def from_settings(cls, settings):
        snapshot = getattr(settings, 'HR_PREVIEW_SNAPSHOT_PATH', '')
        directory = Path(snapshot).parent if snapshot else Path(settings.STORAGE_PATH) / 'hr-preview'
        return cls(enabled=bool(getattr(settings, 'HR_PREVIEW_SYNC_ENABLED', False)), data_dir=directory)

    async def start(self):
        """Never delay application startup on network, seed availability or refresh."""
        if not self.enabled or (self._task is not None and not self._task.done()):
            return
        self._stop.clear()
        self._generation += 1
        self._task = asyncio.create_task(self._run(), name='hr-preview-supervisor')

    async def _pause(self, seconds):
        try:
            await asyncio.wait_for(self._stop.wait(), timeout=seconds)
        except asyncio.TimeoutError:
            pass

    def _spawn_done(self, task, generation):
        # Cancellation during OS process creation must not leave a late child alive.
        if task.cancelled():
            return
        try:
            process = task.result()
        except Exception:
            return
        if (self._stop.is_set() or generation != self._generation) and process.returncode is None:
            try:
                process.kill()
            except ProcessLookupError:
                pass
            asyncio.create_task(process.wait())

    async def _run(self):
        backoff = 5
        while not self._stop.is_set():
            try:
                self._spawn_task = asyncio.create_task(asyncio.create_subprocess_exec(
                    sys.executable, str(self.script), '--watch', '--data-dir', str(self.data_dir),
                    '--interval', str(self.interval),
                    stdin=asyncio.subprocess.DEVNULL,
                    stdout=asyncio.subprocess.DEVNULL,
                    stderr=asyncio.subprocess.DEVNULL,
                ))
                generation = self._generation
                self._spawn_task.add_done_callback(lambda task: self._spawn_done(task, generation))
                self._process = await asyncio.shield(self._spawn_task)
                if self._stop.is_set():
                    return
                logger.info('HR preview collector started')
                exit_code = await self._process.wait()
                if self._stop.is_set():
                    return
                # Exit 2 also represents an existing file-lock owner. Wait instead
                # of competing; this instance can take over after that owner exits.
                delay = 60 if exit_code == 2 else backoff
                logger.warning('HR preview collector exited; retry scheduled (code=%s)', exit_code)
                backoff = min(60, backoff * 2)
                await self._pause(delay)
            except asyncio.CancelledError:
                raise
            except Exception:
                # Do not log exception strings: paths/configuration can be sensitive.
                logger.warning('HR preview collector could not start; retry scheduled')
                await self._pause(backoff)
                backoff = min(60, backoff * 2)
            finally:
                if self._process is not None and self._process.returncode is not None:
                    self._process = None

    async def stop(self):
        """SIGTERM, at most 5 s grace, then SIGKILL and at most 1 s reap."""
        async with self._shutdown_lock:
            self._stop.set()
            self._generation += 1
            process = self._process
            if process is not None and process.returncode is None:
                try:
                    process.terminate()
                except ProcessLookupError:
                    pass
                try:
                    await asyncio.wait_for(asyncio.shield(process.wait()), self.terminate_timeout)
                except asyncio.TimeoutError:
                    try:
                        process.kill()
                    except ProcessLookupError:
                        pass
                    try:
                        await asyncio.wait_for(asyncio.shield(process.wait()), self.kill_timeout)
                    except asyncio.TimeoutError:
                        logger.warning('HR preview collector reap timed out after SIGKILL')
            task = self._task
            if task is not None and not task.done():
                task.cancel()
            if task is not None:
                try:
                    await asyncio.wait_for(asyncio.shield(task), self.kill_timeout)
                except (asyncio.CancelledError, asyncio.TimeoutError):
                    pass
            self._task = None
            self._process = None
            logger.info('HR preview collector supervisor stopped')
