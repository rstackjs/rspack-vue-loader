import { bundle, mfs, mockBundleAndRun } from './utils'

test('named exports', async () => {
  const { exports } = await mockBundleAndRun({
    entry: 'named-exports.vue',
  })
  expect(exports.default.name).toBe('named-exports')
  expect(exports.foo()).toBe(1)
})

test('experimental <script setup>', async () => {
  await mockBundleAndRun({ entry: 'ScriptSetup.vue' })
})

test('should handle custom resource query', async () => {
  const { exports } = await mockBundleAndRun({
    entry: 'custom-query.vue',
  })

  expect(exports.default.data().msg).toBe('Hello from Component A!')
})

test('should support importing external types', async () => {
  const { exports, window } = await mockBundleAndRun({
    entry: 'imported-types.vue',
  })
  expect(exports.default).toMatchObject({
    props: {
      msg: {
        type: window.String,
        required: true,
      },
      id: {
        type: window.Number,
        required: false,
      },
    },
  })
})

test('imports only the normal script with its language loaders', async () => {
  const { exports, code } = await mockBundleAndRun({
    entry: {
      main: './test/fixtures/script-only.vue?vue&type=script-only&lang=ts',
    },
    devtool: 'source-map',
    output: { library: { type: 'window', name: 'exports' } },
  })
  expect(exports.title).toBe('Example')
  expect(exports).not.toHaveProperty('default')
  expect(code).not.toContain('Hello from Component A!')

  const map = JSON.parse(mfs.readFileSync('/test.build.js.map').toString())
  expect(map.sources).toContainEqual(expect.stringMatching(/script-only\.vue$/))
})

test('still compiles the full component without the query', async () => {
  const { exports, instance } = await mockBundleAndRun({
    entry: 'script-only.vue',
  })
  expect(exports.title).toBe('Example')
  expect(instance.$el.textContent).toBe('Example Hello from Component A!')
})

test('preserves explicit default and named exports in script-only imports', async () => {
  const { exports } = await mockBundleAndRun({
    entry: 'named-exports.vue?vue&type=script-only',
  })
  expect(exports.default.name).toBe('named-exports')
  expect(exports.foo()).toBe(1)
})

test.each(['ScriptSetup.vue', 'script-import.vue'])(
  'rejects script-only imports without an inline normal script in %s',
  async (file) => {
    await expect(
      bundle({ entry: `${file}?vue&type=script-only` })
    ).rejects.toThrow('requires an inline <script> block')
  }
)
