import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import net from 'node:net'
import { CompanionFrameType, encodeJsonFrame } from '../src/shared/companion.ts'

/**
 * Lightweight TCP smoke: handshake hello/ok for video + control roles,
 * then a raw byte pipe (stand-in for scrcpy).
 */
describe('companion tcp smoke', () => {
  it('handshakes video and control then pipes raw bytes', async () => {
    const roles = new Set<string>()
    const server = net.createServer((socket) => {
      socket.setNoDelay(true)
      let buffer = Buffer.alloc(0)
      let piping = false
      socket.on('data', (chunk) => {
        if (piping) return
        buffer = Buffer.concat([buffer, chunk])
        if (buffer.length < 4) return
        const length = buffer.readUInt32BE(0)
        if (buffer.length < 4 + length) return
        const body = buffer.subarray(4, 4 + length)
        buffer = buffer.subarray(4 + length)
        const type = body.readUInt8(0)
        assert.equal(type, CompanionFrameType.Hello)
        const hello = JSON.parse(body.subarray(1).toString('utf8')) as { role: string }
        roles.add(hello.role)
        socket.write(
          encodeJsonFrame(CompanionFrameType.HelloOk, { ok: true, serial: 'dev', role: hello.role })
        )
        if (hello.role === 'video') {
          piping = true
          socket.write(Buffer.from([0x00, 0x41, 0x42])) // dummy + meta stub
        }
      })
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const port = (server.address() as net.AddressInfo).port

    const connect = async (role: 'video' | 'control'): Promise<net.Socket> => {
      const client = net.createConnection({ host: '127.0.0.1', port })
      client.setNoDelay(true)
      await new Promise<void>((resolve, reject) => {
        client.once('connect', () => resolve())
        client.once('error', reject)
      })
      client.write(
        encodeJsonFrame(CompanionFrameType.Hello, { v: 1, token: 't', serial: 'dev', role })
      )
      return client
    }

    const video = await connect('video')
    const control = await connect('control')

    const readHelloOk = (socket: net.Socket): Promise<void> =>
      new Promise((resolve, reject) => {
        let buffer = Buffer.alloc(0)
        const timer = setTimeout(() => reject(new Error('timeout')), 2000)
        const onData = (chunk: Buffer): void => {
          buffer = Buffer.concat([buffer, chunk])
          if (buffer.length < 4) return
          const length = buffer.readUInt32BE(0)
          if (buffer.length < 4 + length) return
          const body = buffer.subarray(4, 4 + length)
          assert.equal(body.readUInt8(0), CompanionFrameType.HelloOk)
          clearTimeout(timer)
          socket.off('data', onData)
          resolve()
        }
        socket.on('data', onData)
      })

    await readHelloOk(control)
    // video: HelloOk then raw bytes — read until we see scrcpy-like payload after frame
    await new Promise<void>((resolve, reject) => {
      let buffer = Buffer.alloc(0)
      const timer = setTimeout(() => reject(new Error('timeout')), 2000)
      video.on('data', (chunk) => {
        buffer = Buffer.concat([buffer, chunk])
        if (buffer.length < 4) return
        const length = buffer.readUInt32BE(0)
        if (buffer.length < 4 + length) return
        const body = buffer.subarray(4, 4 + length)
        assert.equal(body.readUInt8(0), CompanionFrameType.HelloOk)
        const rest = buffer.subarray(4 + length)
        if (rest.length >= 3) {
          assert.deepEqual(rest.subarray(0, 3), Buffer.from([0x00, 0x41, 0x42]))
          clearTimeout(timer)
          resolve()
        }
      })
    })

    assert.ok(roles.has('video'))
    assert.ok(roles.has('control'))

    video.destroy()
    control.destroy()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
})
