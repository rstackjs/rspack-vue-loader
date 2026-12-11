import cssesc from 'cssesc'
import { mockBundleAndRun, mfs, genId, normalizeNewline } from './utils'

const parallelCheckLoader = require.resolve('./mock-loaders/parallel-check')

function setParallelVueRule(config: any) {
  const vueRule = config.module.rules.find(
    (r: any) => r.test instanceof RegExp && r.test.test('.vue')
  )
  vueRule.use = [
    { loader: 'rspack-vue-loader', options: {}, parallel: true },
    { loader: parallelCheckLoader, options: {}, parallel: true },
  ]
}

function readCss(stats: Awaited<ReturnType<typeof mockBundleAndRun>>['stats']) {
  const cssAssets = (stats.toJson({ assets: true }).assets ?? []).filter(
    (asset) => asset.name.endsWith('.css')
  )
  expect(cssAssets.length).toBeGreaterThan(0)
  return normalizeNewline(
    cssAssets
      .map((asset) => mfs.readFileSync(`/${asset.name}`).toString())
      .join('\n')
  )
}

test('rspack-vue-loader runs with parallel: true in built-in CSS mode', async () => {
  const { instance, componentModule, stats } = await mockBundleAndRun({
    builtinCss: true,
    entry: 'basic.vue',
    modify: setParallelVueRule,
  })

  expect(instance.$el.tagName).toBe('H2')
  expect(instance.$el.className).toBe('red')
  expect(componentModule.data().msg).toBe('Hello from Component A!')
  expect(readCss(stats)).toContain('comp-a h2')

  const {
    instance: modulesInstance,
    componentModule: modulesComponent,
    stats: modulesStats,
  } = await mockBundleAndRun({
    builtinCss: true,
    entry: 'css-modules.vue',
    modify: setParallelVueRule,
  })

  expect(typeof modulesInstance.style.red).toBe('string')
  expect(typeof modulesInstance.$style.red).toBe('string')
  const scopeId = `data-v-${genId('css-modules.vue')}`
  expect(modulesComponent.__scopeId).toBe(scopeId)

  const css = readCss(modulesStats)
  expect(css).toContain(
    `.${cssesc(modulesInstance.style.red, { isIdentifier: true })}`
  )
  expect(css).toContain(
    `.${cssesc(modulesInstance.$style.red, { isIdentifier: true })}[${scopeId}]`
  )
})

test('rspack-vue-loader runs with parallel: true in css-loader mode', async () => {
  const { window, instance, componentModule } = await mockBundleAndRun({
    entry: 'basic.vue',
    modify: setParallelVueRule,
  })

  expect(instance.$el.tagName).toBe('H2')
  expect(componentModule.data().msg).toBe('Hello from Component A!')
  const style = normalizeNewline(
    window.document.querySelector('style')!.textContent!
  )
  expect(style).toContain('comp-a h2 {\n  color: #f00;\n}')
})

test('rspack-vue-loader runs with parallel: true for pre-processed templates', async () => {
  const { instance, componentModule } = await mockBundleAndRun({
    builtinCss: true,
    entry: 'pre.vue',
    module: {
      rules: [
        {
          test: /\.pug$/,
          loader: 'pug-plain-loader',
        },
      ],
    },
    modify: setParallelVueRule,
  })

  expect(instance.$el.children[0].tagName).toBe('H1')
  expect(instance.$el.children[1].tagName).toBe('COMP-A')
  expect(instance.$el.children[2].tagName).toBe('COMP-B')
  expect(componentModule.data().msg).toBe('Hello from SWC')
})

test('VueLoaderPlugin preserves parallel: true on user JS and CSS rules', async () => {
  const { instance: builtinInstance, stats: builtinStats } =
    await mockBundleAndRun({
      builtinCss: true,
      entry: 'basic.vue',
      modify: (config: any) => {
        config.module.rules.push({
          test: /\.js$/,
          use: [{ loader: parallelCheckLoader, options: {}, parallel: true }],
        })
        const cssRule = config.module.rules.find(
          (r: any) => r.test instanceof RegExp && r.test.test('.css')
        )
        for (const subRule of cssRule.oneOf) {
          subRule.use = [
            { loader: parallelCheckLoader, options: {}, parallel: true },
          ]
        }
      },
    })

  expect(builtinInstance.$el.tagName).toBe('H2')
  expect(readCss(builtinStats)).toContain('comp-a h2')

  const { window, instance: cssLoaderInstance } = await mockBundleAndRun({
    entry: 'basic.vue',
    modify: (config: any) => {
      config.module.rules.push({
        test: /\.js$/,
        use: [{ loader: parallelCheckLoader, options: {}, parallel: true }],
      })
      const cssRule = config.module.rules.find(
        (r: any) => r.test instanceof RegExp && r.test.test('.css')
      )
      cssRule.use = [
        ...cssRule.use,
        { loader: parallelCheckLoader, options: {}, parallel: true },
      ]
    },
  })

  expect(cssLoaderInstance.$el.tagName).toBe('H2')
  const style = normalizeNewline(
    window.document.querySelector('style')!.textContent!
  )
  expect(style).toContain('comp-a h2 {\n  color: #f00;\n}')
})
