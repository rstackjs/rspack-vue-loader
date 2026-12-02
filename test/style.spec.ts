import cssesc from 'cssesc'
import { SourceMapConsumer } from 'source-map'
import { pitch } from 'rspack-vue-loader/pitcher'
import {
  bundle,
  mockBundleAndRun,
  mfs,
  genId,
  normalizeNewline,
  DEFAULT_VUE_USE,
} from './utils'

const builtinCssOptions = {
  builtinCss: true,
  vue: {
    experimentalInlineMatchResource: true,
  },
}

function readEmittedCss(stats: Awaited<ReturnType<typeof bundle>>['stats']) {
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

test('built-in CSS supports normal and scoped styles', async () => {
  const { stats } = await bundle({
    ...builtinCssOptions,
    entry: 'scoped-css.vue',
  })
  const cssAssets = stats
    .toJson({ assets: true })
    .assets?.filter((asset) => asset.name.endsWith('.css'))

  expect(cssAssets?.length).toBeGreaterThan(0)
  const css = normalizeNewline(
    cssAssets!
      .map((asset) => mfs.readFileSync(`/${asset.name}`).toString())
      .join('\n')
  )
  const scopeId = `data-v-${genId('scoped-css.vue')}`
  expect(css).toContain(`.test[${scopeId}]`)
})

test('built-in CSS supports CSS modules', async () => {
  const { instance } = await mockBundleAndRun({
    ...builtinCssOptions,
    entry: 'css-modules-extend.vue',
  })

  expect(instance.$style.red).toBeDefined()
  expect(instance.$el.className).toBe(instance.$style.red)

  const { instance: namedInstance, stats } = await mockBundleAndRun({
    ...builtinCssOptions,
    entry: 'css-modules.vue',
  })

  expect(namedInstance.style.red).toBeDefined()
  expect(namedInstance.$style.red).toBeDefined()

  const cssAssets = (stats.toJson({ assets: true }).assets ?? []).filter(
    (asset) => asset.name.endsWith('.css')
  )
  expect(cssAssets.length).toBeGreaterThan(0)
  const css = normalizeNewline(
    cssAssets
      .map((asset) => mfs.readFileSync(`/${asset.name}`).toString())
      .join('\n')
  )
  const escapedNamed = cssesc(namedInstance.style.red, { isIdentifier: true })
  const escapedScoped = cssesc(namedInstance.$style.red, {
    isIdentifier: true,
  })
  const scopeId = `data-v-${genId('css-modules.vue')}`
  expect(css).toContain(`.${escapedNamed}`)
  expect(css).toContain(`.${escapedScoped}[${scopeId}]`)
})

test('built-in CSS exports inline styles for custom elements', async () => {
  const { componentModule } = await mockBundleAndRun({
    ...builtinCssOptions,
    entry: 'custom-element.ce.vue',
  })

  expect(componentModule.styles).toHaveLength(1)
  expect(componentModule.styles[0]).toContain('color: red')
})

test('built-in CSS resolves asset URLs in CSS modules with empty publicPath', async () => {
  const { instance, stats } = await mockBundleAndRun({
    ...builtinCssOptions,
    entry: 'css-modules-asset.vue',
    output: {
      publicPath: '',
    },
    module: {
      rules: [
        {
          test: /\.png$/,
          type: 'asset/resource',
        },
      ],
    },
  })

  expect(instance.$style.banner).toBeDefined()
  expect(instance.$el.className).toBe(instance.$style.banner)

  const assets = stats.toJson({ assets: true }).assets ?? []
  const pngAssets = assets.filter((asset) => asset.name.endsWith('.png'))
  const cssAssets = assets.filter((asset) => asset.name.endsWith('.css'))

  expect(pngAssets).toHaveLength(1)
  expect(cssAssets.length).toBeGreaterThan(0)

  const css = normalizeNewline(
    cssAssets
      .map((asset) => mfs.readFileSync(`/${asset.name}`).toString())
      .join('\n')
  )
  expect(css).toContain(pngAssets[0].name)
  expect(css).not.toContain('./logo.png')
})

test('built-in CSS resolves asset URLs in custom element inline styles with empty publicPath', async () => {
  const { componentModule, stats } = await mockBundleAndRun({
    ...builtinCssOptions,
    entry: 'custom-element-asset.ce.vue',
    output: {
      publicPath: '',
    },
    module: {
      rules: [
        {
          test: /\.png$/,
          type: 'asset/resource',
        },
      ],
    },
  })

  expect(componentModule.styles).toHaveLength(1)

  const assets = stats.toJson({ assets: true }).assets ?? []
  const pngAssets = assets.filter((asset) => asset.name.endsWith('.png'))

  expect(pngAssets).toHaveLength(1)
  expect(componentModule.styles[0]).toContain('color: red')
  expect(componentModule.styles[0]).toContain(pngAssets[0].name)
  expect(componentModule.styles[0]).not.toContain('./logo.png')
})

test('built-in CSS preserves preprocessor source maps for CSS modules', async () => {
  const { stats } = await bundle({
    ...builtinCssOptions,
    entry: 'css-modules.vue',
    devtool: 'source-map',
    modify: (config: any) => {
      const cssRule = config.module.rules.find(
        (r: any) => r.test instanceof RegExp && r.test.test('.css')
      )
      const moduleRule = cssRule.oneOf.find((r: any) => !r.resourceQuery)
      moduleRule.use = [require.resolve('./mock-loaders/css-sourcemap')]
    },
  })

  const cssAssets = (stats.toJson({ assets: true }).assets ?? []).filter(
    (asset) => asset.name.endsWith('.css')
  )
  expect(cssAssets.length).toBeGreaterThan(0)

  const cssAsset = cssAssets[0]
  const css = normalizeNewline(mfs.readFileSync(`/${cssAsset.name}`).toString())
  const rawMap = mfs.readFileSync(`/${cssAsset.name}.map`).toString()

  expect(css).toContain('/* injected-1 */')
  expect(css.match(/\/\* injected-1 \*\//g)).toHaveLength(2)

  const scopeId = `data-v-${genId('css-modules.vue')}`
  const lines = css.split('\n')
  const scopedSelectorLine = lines.findIndex((line) => line.includes(scopeId))
  expect(scopedSelectorLine).toBeGreaterThan(-1)

  const declLineIndex = lines.findIndex(
    (line, index) => index > scopedSelectorLine && line.includes('color: red;')
  )
  expect(declLineIndex).toBeGreaterThan(-1)

  const smc = new SourceMapConsumer(JSON.parse(rawMap))
  const pos = smc.originalPositionFor({
    line: declLineIndex + 1,
    column: lines[declLineIndex].indexOf('color'),
  })

  expect(pos.source).toMatch(/test\/fixtures\/css-modules\.vue$/)
  expect(pos.line).toBe(15)
  expect(pos.column).toBe(2)
})

test('built-in CSS supports rules registered by plugins after VueLoaderPlugin', async () => {
  const { instance } = await mockBundleAndRun({
    ...builtinCssOptions,
    entry: 'css-modules-extend.vue',
    modify: (config: any) => {
      config.module.rules = config.module.rules.filter(
        (r: any) => !(r.test instanceof RegExp && r.test.test('.css'))
      )
      config.plugins.push({
        apply(compiler: any) {
          compiler.options.module.rules.push({
            test: /\.css$/,
            type: 'css/auto',
            parser: {
              namedExports: false,
            },
          })
        },
      })
    },
  })

  expect(instance.$style.red).toBeDefined()
  expect(instance.$el.className).toBe(instance.$style.red)
})

test('experimentalInlineMatchResource preserves non-css-loader JS style loaders', async () => {
  const { componentModule } = await mockBundleAndRun({
    entry: 'custom-element.ce.vue',
    vue: {
      experimentalInlineMatchResource: true,
    },
    modify: (config: any) => {
      const cssRule = config.module.rules.find(
        (r: any) => r.test instanceof RegExp && r.test.test('.css')
      )
      cssRule.use = [require.resolve('./mock-loaders/style-raw-js')]
    },
  })

  expect(componentModule.styles).toHaveLength(1)
  expect(componentModule.styles[0]).toContain('color: red')
})

test('built-in CSS requires experimentalInlineMatchResource', async () => {
  const { stats } = await bundle(
    {
      builtinCss: true,
      vue: {
        experimentalInlineMatchResource: false,
      },
      entry: 'basic.vue',
    },
    true
  )

  expect(stats.hasErrors()).toBe(true)
  expect(stats.toString({ all: false, errors: true })).toContain(
    '`experimentalInlineMatchResource` should be enabled when using native CSS modules'
  )
})

test('built-in CSS supports scoped and module styles in production with module concatenation', async () => {
  const { componentModule: scopedModule, stats: scopedStats } =
    await mockBundleAndRun({
      ...builtinCssOptions,
      mode: 'production',
      optimization: {
        concatenateModules: true,
      },
      entry: 'scoped-css.vue',
    })

  expect(scopedModule.__scopeId).toMatch(/^data-v-[0-9a-f]{8}$/)
  const scopedCss = readEmittedCss(scopedStats)
  expect(scopedCss).toContain(`.test[${scopedModule.__scopeId}]`)
  expect(scopedCss).toContain(`h1[${scopedModule.__scopeId}]`)

  const {
    instance,
    componentModule: cssModuleComponent,
    stats,
  } = await mockBundleAndRun({
    ...builtinCssOptions,
    mode: 'production',
    optimization: {
      concatenateModules: true,
    },
    entry: 'css-modules.vue',
  })

  expect(typeof instance.style.red).toBe('string')
  expect(instance.style.red).not.toBe('red')
  expect(instance.style.red).not.toContain('__RSPACK_PLUGIN_CSS_MODULE_ID__')
  expect(typeof instance.$style.red).toBe('string')
  expect(instance.$style.red).not.toBe('red')
  expect(instance.$style.red).not.toContain('__RSPACK_PLUGIN_CSS_MODULE_ID__')
  expect(cssModuleComponent.__scopeId).toMatch(/^data-v-[0-9a-f]{8}$/)

  const css = readEmittedCss(stats)
  const escapedNamed = cssesc(instance.style.red, { isIdentifier: true })
  const escapedScoped = cssesc(instance.$style.red, { isIdentifier: true })
  expect(css).toContain(`.${escapedNamed}`)
  expect(css).toContain(`.${escapedScoped}[${cssModuleComponent.__scopeId}]`)
})

test('built-in CSS supports CSS modules with exportsOnly in production concatenation', async () => {
  const { instance, stats } = await mockBundleAndRun({
    ...builtinCssOptions,
    mode: 'production',
    optimization: {
      concatenateModules: true,
      minimize: false,
    },
    entry: 'css-modules.vue',
    modify: (config: any) => {
      const cssRule = config.module.rules.find(
        (r: any) => r.test instanceof RegExp && r.test.test('.css')
      )
      const moduleRule = cssRule.oneOf.find((r: any) => !r.resourceQuery)
      moduleRule.generator = {
        exportsOnly: true,
        esModule: true,
      }
    },
  })

  expect(typeof instance.style.red).toBe('string')
  expect(instance.style.red).not.toBe('red')
  expect(instance.style.red).not.toContain('__RSPACK_PLUGIN_CSS_MODULE_ID__')
  expect(typeof instance.$style.red).toBe('string')
  expect(instance.$style.red).not.toBe('red')
  expect(instance.$style.red).not.toContain('__RSPACK_PLUGIN_CSS_MODULE_ID__')

  const cssAssets = (stats.toJson({ assets: true }).assets ?? []).filter(
    (asset) => asset.name.endsWith('.css')
  )
  expect(cssAssets).toHaveLength(0)
})

test('built-in CSS supports external style src for normal, scoped, and module styles', async () => {
  const { stats } = await bundle({
    ...builtinCssOptions,
    entry: 'style-import.vue',
  })

  const css = readEmittedCss(stats)
  expect(css).toMatch(/h1\s*\{\s*color:\s*red;?\s*\}/)
  expect(css).toContain(`h1[data-v-${genId('style-import.vue')}]`)
  expect(css).toContain('color: green')

  const { instance, stats: moduleStats } = await mockBundleAndRun({
    ...builtinCssOptions,
    entry: 'style-import-module.vue',
  })

  expect(typeof instance.$style.red).toBe('string')
  expect(instance.$style.red).not.toBe('red')
  expect(typeof instance.named.red).toBe('string')
  expect(instance.named.red).not.toBe('red')
  expect(instance.$el.className).toContain(instance.$style.red)
  expect(instance.$el.className).toContain(instance.named.red)

  const moduleCss = readEmittedCss(moduleStats)
  const escapedDefault = cssesc(instance.$style.red, { isIdentifier: true })
  const escapedNamed = cssesc(instance.named.red, { isIdentifier: true })
  expect(moduleCss).toContain(`.${escapedDefault}`)
  expect(moduleCss).toContain(
    `.${escapedNamed}[data-v-${genId('style-import-module.vue')}]`
  )
})

test('built-in CSS supports v-bind() in CSS', async () => {
  const { window, instance, stats } = await mockBundleAndRun({
    ...builtinCssOptions,
    entry: 'style-v-bind.vue',
  })

  const shortId = genId('style-v-bind.vue')
  const css = readEmittedCss(stats)
  expect(css).toContain(`color: var(--${shortId}-color)`)
  expect(css).toContain(`font-size: var(--${shortId}-font\\.size)`)

  const computedStyle = window.getComputedStyle(instance.$el)
  expect(computedStyle.getPropertyValue(`--${shortId}-color`)).toBe('red')
  expect(computedStyle.getPropertyValue(`--${shortId}-font.size`)).toBe('2em')
})

test('built-in CSS requires Rspack >= 2.3.5 for inline and module styles', () => {
  const runPitch = (
    resourceQuery: string,
    type: string,
    rspackVersion: string
  ) => {
    const emitError = rstest.fn()
    const result = pitch.call({
      resourcePath: '/test.vue',
      resourceQuery,
      resource: `/test.vue${resourceQuery}`,
      loaders: [],
      query: {
        experimentalInlineMatchResource: true,
      },
      _module: {
        type,
      },
      _compiler: {
        webpack: {
          rspackVersion,
        },
      },
      emitError,
    } as any)
    return { result, emitError }
  }

  const belowMinModule = runPitch(
    '?vue&type=style&module=true&lang=css',
    'css/module',
    '2.3.4'
  )
  expect(belowMinModule.result).toBe('')
  expect(belowMinModule.emitError).toHaveBeenCalledWith(
    expect.objectContaining({
      message:
        '`inline` or `module` requires Rspack >= 2.3.5 when using native CSS modules',
    })
  )

  const prereleaseInline = runPitch(
    '?vue&type=style&inline&lang=css',
    'css/auto',
    '2.3.5-beta.0'
  )
  expect(prereleaseInline.result).toBe('')
  expect(prereleaseInline.emitError).toHaveBeenCalledWith(
    expect.objectContaining({
      message:
        '`inline` or `module` requires Rspack >= 2.3.5 when using native CSS modules',
    })
  )

  const supportedModule = runPitch(
    '?vue&type=style&module=true&lang=css',
    'css/module',
    '2.3.5'
  )
  expect(supportedModule.result).toBeUndefined()
  expect(supportedModule.emitError).not.toHaveBeenCalled()

  const scopedBelowMin = runPitch(
    '?vue&type=style&scoped=true&lang=css',
    'css/auto',
    '2.3.4'
  )
  expect(scopedBelowMin.result).toBeUndefined()
  expect(scopedBelowMin.emitError).not.toHaveBeenCalled()

  const plainBelowMin = runPitch(
    '?vue&type=style&lang=css',
    'css/auto',
    '1.7.12'
  )
  expect(plainBelowMin.result).toBeUndefined()
  expect(plainBelowMin.emitError).not.toHaveBeenCalled()
})

test('scoped style', async () => {
  const { window, instance, componentModule } = await mockBundleAndRun({
    entry: 'scoped-css.vue',
  })

  const shortId = genId('scoped-css.vue')
  const scopeId = 'data-v-' + shortId
  expect(componentModule.__scopeId).toBe(scopeId)

  // <div>
  //   <div><h1>hi</h1></div>
  //   <p class="abc def">hi</p>
  //   <template v-if="ok"><p class="test">yo</p></template>
  //   <svg><template><p></p></template></svg>
  // </div>
  expect(instance.$el.children[0].tagName).toBe('DIV')
  expect(instance.$el.children[1].tagName).toBe('P')
  expect(instance.$el.children[1].className).toBe('abc def')
  expect(instance.$el.children[2].tagName).toBe('P')
  expect(instance.$el.children[2].className).toBe('test')

  const style = normalizeNewline(
    window.document.querySelector('style')!.textContent!
  )

  expect(style).toContain(`.test[${scopeId}] {\n  color: yellow;\n}`)
  expect(style).toContain(`.test[${scopeId}]:after {\n  content: 'bye!';\n}`)
  expect(style).toContain(`h1[${scopeId}] {\n  color: green;\n}`)
  // scoped keyframes
  // note: vue 3 uses short ids for keyframes
  // see https://github.com/vuejs/vue-next/commit/5f271515cf17e541a2a085d23854dac7e45e074e
  expect(style).toContain(
    `.anim[${scopeId}] {\n  animation: color-${shortId} 5s infinite, other 5s;`
  )
  expect(style).toContain(
    `.anim-2[${scopeId}] {\n  animation-name: color-${shortId}`
  )
  expect(style).toContain(
    `.anim-3[${scopeId}] {\n  animation: 5s color-${shortId} infinite, 5s other;`
  )
  expect(style).toContain(`@keyframes color-${shortId} {`)
  expect(style).toContain(`@-webkit-keyframes color-${shortId} {`)

  expect(style).toContain(
    `.anim-multiple[${scopeId}] {\n  animation: color-${shortId} 5s infinite,opacity-${shortId} 2s;`
  )
  expect(style).toContain(
    `.anim-multiple-2[${scopeId}] {\n  animation-name: color-${shortId},opacity-${shortId};`
  )
  expect(style).toContain(`@keyframes opacity-${shortId} {`)
  expect(style).toContain(`@-webkit-keyframes opacity-${shortId} {`)
  // >>> combinator
  expect(style).toContain(`.foo p[${scopeId}] .bar {\n  color: red;\n}`)
})

test('CSS Modules', async () => {
  const testWithIdent = async (
    localIdentName: string | undefined,
    regexToMatch: RegExp
  ) => {
    const baseLoaders = [
      'style-loader',
      {
        loader: 'css-loader',
        options: {
          modules: {
            namedExport: false,
            ...(localIdentName ? { localIdentName } : {}),
          },
        },
      },
    ]

    const { window, instance } = await mockBundleAndRun({
      entry: 'css-modules.vue',
      modify: (config: any) => {
        config!.module!.rules = [
          {
            test: /\.vue$/,
            use: [DEFAULT_VUE_USE],
          },
          {
            test: /\.css$/,
            type: 'javascript/auto',
            use: baseLoaders,
          },
        ]
      },
    })

    // get local class name
    const className = instance.$style.red
    const escapedClassName = cssesc(instance.$style.red, { isIdentifier: true })
    expect(className).toMatch(regexToMatch)

    // class name in style
    let style = [].slice
      .call(window.document.querySelectorAll('style'))
      .map((style: any) => {
        return style!.textContent
      })
      .join('\n')
    style = normalizeNewline(style)
    expect(style).toContain('.' + escapedClassName + ' {\n  color: red;\n}')

    // animation name
    const match = style.match(/@keyframes\s+(\S+)\s+{/)
    expect(match).toHaveLength(2)
    const animationName = match[1]
    expect(animationName).not.toBe('fade')
    expect(style).toContain('animation: ' + animationName + ' 1s;')

    // default module + scoped
    const anotherClassName = instance.$style.red
    const escapedAnotherClassName = cssesc(instance.$style.red, {
      isIdentifier: true,
    })
    expect(anotherClassName).toMatch(regexToMatch)
    const id = 'data-v-' + genId('css-modules.vue')
    expect(style).toContain('.' + escapedAnotherClassName + '[' + id + ']')
  }

  // default ident
  await testWithIdent(undefined, /^[a-zA-Z0-9_-]{16}$/)

  // custom ident
  await testWithIdent(
    '[path][name]---[local]---[hash:base64:5]',
    /css-modules---red---\w{5}/
  )
})

test('CSS Modules Extend', async () => {
  const baseLoaders = [
    'style-loader',
    {
      loader: 'css-loader',
      options: {
        modules: { namedExport: false },
      },
    },
  ]

  const { window, instance } = await mockBundleAndRun({
    entry: 'css-modules-extend.vue',
    modify: (config: any) => {
      config!.module!.rules = [
        {
          test: /\.vue$/,
          use: [DEFAULT_VUE_USE],
        },
        {
          test: /\.css$/,
          type: 'javascript/auto',
          use: baseLoaders,
        },
      ]
    },
  })

  expect(instance.$el.className).toBe(instance.$style.red)
  const escapedClassName = cssesc(instance.$style.red, { isIdentifier: true })
  const style = window.document.querySelectorAll('style')![1]!.textContent
  expect(style).toContain(`.${escapedClassName} {\n  color: #FF0000;\n}`)
})

test('v-bind() in CSS', async () => {
  const { window, instance } = await mockBundleAndRun({
    entry: 'style-v-bind.vue',
  })

  const shortId = genId('style-v-bind.vue')
  const style = normalizeNewline(
    window.document.querySelector('style')!.textContent!
  )

  expect(style).toMatch(`color: var(--${shortId}-color);`)
  expect(style).toMatch(`font-size: var(--${shortId}-font\\.size);`)

  const computedStyle = window.getComputedStyle(instance.$el)
  // Because the tests run in JSDOM, we can't directly get the computed `color` value.
  // To get around this, we test the corresponding CSS variable instead.
  expect(computedStyle.getPropertyValue(`--${shortId}-color`)).toBe('red')
  expect(computedStyle.getPropertyValue(`--${shortId}-font.size`)).toBe('2em')
})
