'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

function freePort() {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.listen(0, '127.0.0.1', () => {
            const { port } = srv.address();
            srv.close(() => resolve(port));
        });
        srv.on('error', reject);
    });
}

function get(port, urlPath) {
    return new Promise(resolve => {
        const req = http.get({ host: '127.0.0.1', port, path: urlPath }, res => {
            res.resume();
            res.on('end', () => resolve({ status: res.statusCode }));
            res.on('error', () => resolve({ status: res.statusCode, aborted: true }));
            res.on('aborted', () => resolve({ status: res.statusCode, aborted: true }));
        });
        req.on('error', err => resolve({ error: err.code }));
    });
}

// A file that passes existsSync but cannot be read (here: a directory, the same
// 'error' event a deleted or unreadable file raises mid-request) must not take the
// whole server down.
test('读取静态文件失败时不会让服务进程崩溃', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-stream-err-'));
    fs.mkdirSync(path.join(tmp, 'android-client', 'icon.png'), { recursive: true });
    const port = await freePort();
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
        env: {
            ...process.env,
            PORT: String(port),
            DB_PATH: path.join(tmp, 'db.json'),
            BACKUP_DIR: path.join(tmp, 'backups'),
            ADMIN_PASSWORD: 'stream-error-pass'
        },
        stdio: 'ignore'
    });
    let exitCode = null;
    child.on('exit', code => { exitCode = code === null ? 'signal' : code; });
    try {
        let up = false;
        for (let i = 0; i < 50 && !up && exitCode === null; i++) {
            up = !(await get(port, '/api/app/icon.nonexistent')).error;
            if (!up) await new Promise(r => setTimeout(r, 100));
        }
        assert.ok(up, 'server did not start');
        await get(port, '/api/app/icon');
        await new Promise(r => setTimeout(r, 200));
        assert.equal(exitCode, null, 'server process exited after a failed file read');
        const after = await get(port, '/api/sites');
        assert.equal(after.status, 200, 'server stopped answering requests');
    } finally {
        child.kill('SIGKILL');
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
