import type { LoaderDefinitionFunction, LoaderContext } from '@rspack/core'
import * as qs from 'querystring'
import { gte, valid } from 'semver'
import { isNativeCSSModule, stringifyRequest } from './util'
import { VueLoaderOptions } from '.'

const selfPath = require.resolve('./index')
const stylePostLoaderPath = require.resolve('./stylePostLoader')
const styleInlineLoaderPath = require.resolve('./styleInlineLoader')

type Loader = LoaderContext<VueLoaderOptions>['loaders'][number]

const isESLintLoader = (l: Loader) => /(\/|\\|@)eslint-loader/.test(l.path)
const isNullLoader = (l: Loader) => /(\/|\\|@)null-loader/.test(l.path)
const isCSSLoader = (l: Loader) => /(\/|\\|@)css-loader/.test(l.path)
const isCacheLoader = (l: Loader) => /(\/|\\|@)cache-loader/.test(l.path)
const isNotPitcher = (l: Loader) => l.path !== __filename
const isStylePostLoader = (l: Loader) => l.path === stylePostLoaderPath

const pitcher: LoaderDefinitionFunction = function (code, map) {
  this.callback(null, code, map)
}

function normalizeLoaders(rawLoaders: Loader[], isInlineBlock: boolean) {
  let loaders = rawLoaders.filter(
    (l) => isNotPitcher(l) && !isStylePostLoader(l)
  )
  // eslint-loader may get matched multiple times
  // if this is an inline block, since the whole file itself is being linted,
  // remove eslint-loader to avoid duplicate linting.
  if (isInlineBlock) {
    loaders = loaders.filter((l: Loader) => !isESLintLoader(l))
  }

  // Important: dedupe loaders keeping the rightmost (inline) occurrence so
  // rules matching a lang-less matchResource (e.g. `.vue`) never move
  // vue-loader ahead of block loaders.
  const seen = new Set<string>()
  const deduped: Loader[] = []
  for (let i = loaders.length - 1; i >= 0; i--) {
    const loader = loaders[i]
    const identifier =
      typeof loader === 'string'
        ? loader
        : // Dedupe based on both path and query if available. This is important
          // in Vue CLI so that postcss-loaders with different options can co-exist
          loader.path + loader.query
    if (!seen.has(identifier)) {
      seen.add(identifier)
      deduped.push(loader)
    }
  }
  return deduped.reverse()
}

// This pitching loader is responsible for intercepting vue block requests
// only when loader list rewriting, ignoring, or two-hop bridging is needed.
export const pitch = function () {
  const context = this as LoaderContext<VueLoaderOptions>
  const rawLoaders = context.loaders.filter(
    (l) => isNotPitcher(l) && !isStylePostLoader(l)
  )

  // do not inject if user uses null-loader to void the type (#1239)
  if (rawLoaders.some(isNullLoader)) {
    return
  }

  const query = qs.parse(context.resourceQuery.slice(1))
  const isInlineBlock = /\.vue$/.test(context.resourcePath)
  const loaders = normalizeLoaders(rawLoaders, isInlineBlock)
  const loadersChanged = loaders.length !== rawLoaders.length

  // Inject style-post-loader before css-loader for scoped CSS and trimming
  if (query.type === `style`) {
    if (isNativeCSSModule(context._module?.type)) {
      // If the current module uses native CSS, pass it through directly so
      // Rspack's built-in CSS pipeline handles parsing and exports.
      if (query.inline != null || query.module != null) {
        const rspackVersion = context._compiler?.webpack.rspackVersion
        if (
          !rspackVersion ||
          !valid(rspackVersion) ||
          !gte(rspackVersion, '2.3.5')
        ) {
          context.emitError(
            new Error(
              '`inline` or `module` requires Rspack >= 2.3.5 when using native CSS modules'
            )
          )
          return ''
        }
      }

      return
    }

    const lang = (query.lang as string) || 'css'
    const ext = query.module ? `module.${lang}` : lang
    const cssLoaderIndex = loaders.findIndex(isCSSLoader)
    if (cssLoaderIndex > -1) {
      // if inlined, ignore any loaders after css-loader and replace w/ inline
      // loader
      const afterLoaders =
        query.inline != null
          ? [styleInlineLoaderPath]
          : loaders.slice(0, cssLoaderIndex + 1)
      const beforeLoaders = loaders.slice(cssLoaderIndex + 1)
      return genProxyModule(
        [...afterLoaders, stylePostLoaderPath, ...beforeLoaders],
        context,
        !!query.module || query.inline != null,
        ext
      )
    }

    if (!loadersChanged) {
      return
    }

    return genProxyModule(
      loaders,
      context,
      !!query.module || query.inline != null,
      ext
    )
  }

  if (query.type === `template`) {
    // Pre-processed templates (e.g. lang="pug") first match user pre-processor
    // rules via `.<lang>`, then hop to `.(js|ts)` with `__vue_compiled` so
    // templateLoader runs before user JS/TS rules and post loaders.
    if (query.lang && !('__vue_compiled' in query)) {
      const preLoaders = normalizeLoaders(
        context.loaders.slice(context.loaderIndex + 1),
        isInlineBlock
      )
      const nextLang = query.ts ? 'ts' : 'js'
      const nextQuery = `${context.resourceQuery}&__vue_compiled`
      const loaderStrings = preLoaders.map((loader) =>
        typeof loader === 'string' ? loader : loader.request
      )
      const resource = context.resourcePath + nextQuery
      const request = stringifyRequest(
        context,
        [
          context.resourcePath,
          `.${nextLang}`,
          nextQuery,
          '!=!',
          [...loaderStrings, resource].join('!'),
        ].join('')
      )
      return `export * from ${request}`
    }

    if (!loadersChanged) {
      return
    }

    return genProxyModule(loaders, context, false, query.ts ? 'ts' : 'js')
  }

  // if a custom block has no other matching loader other than vue-loader itself
  // or cache-loader, we should ignore it
  if (query.type === `custom` && shouldIgnoreCustomBlock(loaders)) {
    return ``
  }

  if (!loadersChanged) {
    return
  }

  // Rewrite request only when loaders changed (e.g. deduped or eslint-loader stripped).
  return genProxyModule(loaders, context, true, (query.lang as string) || 'js')
}

function genProxyModule(
  loaders: (Loader | string)[],
  context: LoaderContext<VueLoaderOptions>,
  exportDefault = true,
  lang = 'js'
) {
  const request = genRequest(loaders, lang, context)
  // return a proxy module which simply re-exports everything from the
  // actual request. Note for template blocks the compiled module has no
  // default export.
  return (
    (exportDefault ? `export { default } from ${request}; ` : ``) +
    `export * from ${request}`
  )
}

function genRequest(
  loaders: (Loader | string)[],
  lang: string,
  context: LoaderContext<VueLoaderOptions>
) {
  const loaderStrings = loaders.map((loader) => {
    return typeof loader === 'string' ? loader : loader.request
  })
  const resource = context.resourcePath + context.resourceQuery
  const inlineLoaderRequest = [
    '-!',
    [...loaderStrings, resource].join('!'),
  ].join('')

  return stringifyRequest(
    context,
    [
      context.resourcePath,
      lang ? `.${lang}` : '',
      context.resourceQuery,
      '!=!',
      inlineLoaderRequest,
    ].join('')
  )
}

function shouldIgnoreCustomBlock(loaders: Loader[]) {
  const actualLoaders = loaders.filter((loader) => {
    // vue-loader
    if (loader.path === selfPath) {
      return false
    }
    // cache-loader
    if (isCacheLoader(loader)) {
      return false
    }
    return true
  })
  return actualLoaders.length === 0
}

export default pitcher
