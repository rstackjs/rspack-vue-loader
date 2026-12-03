import * as path from 'path'
import * as qs from 'querystring'
import type { VueLoaderOptions } from '.'
import type { RuleSetRule, RuleSetUseItem, Compiler } from '@rspack/core'
import { needHMR } from './util'
import { invalidateScript, typeDepToSFCMap } from './resolveScript'
import { compiler as vueCompiler } from './compiler'
import { descriptorCache } from './descriptorCache'

const id = 'vue-loader-plugin'
const NS = 'vue-loader'

const pkgName = require('../package.json').name as string
const loaderPath = require.resolve('./index')
const loaderDir = path.dirname(loaderPath)

function isVueLoader(loader: string): boolean {
  return (
    loader === pkgName ||
    loader === loaderPath ||
    loader === loaderDir ||
    /^rspack-vue-loader|(\/|\\|@)rspack-vue-loader/.test(loader)
  )
}

function getOptionsObject(options: unknown): VueLoaderOptions {
  return typeof options === 'object' && options !== null
    ? (options as VueLoaderOptions)
    : {}
}

function findVueLoaderInUse(
  use: RuleSetRule['use']
): { found: boolean; options: VueLoaderOptions } | null {
  if (!use || typeof use === 'function') {
    return null
  }
  const items: RuleSetUseItem[] = Array.isArray(use) ? use : [use]
  for (const item of items) {
    if (typeof item === 'string') {
      if (isVueLoader(item)) {
        return { found: true, options: {} }
      }
    } else if (
      item &&
      typeof item === 'object' &&
      typeof item.loader === 'string' &&
      isVueLoader(item.loader)
    ) {
      return { found: true, options: getOptionsObject(item.options) }
    }
  }
  return null
}

function findVueLoaderOptions(rules: RuleSetRule[]): {
  found: boolean
  options: VueLoaderOptions
} {
  for (const rule of rules) {
    if (!rule || typeof rule !== 'object') {
      continue
    }
    if (typeof rule.loader === 'string' && isVueLoader(rule.loader)) {
      return { found: true, options: getOptionsObject(rule.options) }
    }
    const fromUse = findVueLoaderInUse(rule.use)
    if (fromUse) {
      return fromUse
    }
    if (Array.isArray(rule.rules)) {
      const nested = findVueLoaderOptions(rule.rules as RuleSetRule[])
      if (nested.found) {
        return nested
      }
    }
    if (Array.isArray(rule.oneOf)) {
      const nested = findVueLoaderOptions(rule.oneOf as RuleSetRule[])
      if (nested.found) {
        return nested
      }
    }
  }
  return { found: false, options: {} }
}

class VueLoaderPlugin {
  static NS = NS

  apply(compiler: Compiler) {
    const normalModule = compiler.webpack.NormalModule

    // add NS marker so that the loader can detect and report missing plugin
    compiler.hooks.compilation.tap(id, (compilation) => {
      normalModule
        .getCompilationHooks(compilation)
        .loader.tap(id, (loaderContext: any) => {
          loaderContext[NS] = true
        })
    })

    compiler.hooks.afterPlugins.tap(id, () => {
      const rules = (compiler.options.module!.rules ??= []) as RuleSetRule[]
      const { found, options: vueLoaderOptions } = findVueLoaderOptions(rules)

      if (!found) {
        throw new Error(
          `[VueLoaderPlugin Error] No matching use for vue-loader is found.\n` +
            `Make sure the rule matching .vue files include vue-loader in its use.`
        )
      }

      const pitcherRule: RuleSetRule = {
        loader: require.resolve('./pitcher'),
        resourceQuery: (query?: string) => {
          if (!query) {
            return false
          }
          const parsed = qs.parse(query.slice(1))
          return parsed.vue != null
        },
      }

      const stylePostRule: RuleSetRule = {
        enforce: 'post',
        loader: require.resolve('./stylePostLoader'),
        options: {
          nativeOnly: true,
        },
        resourceQuery: (query?: string) => {
          if (!query) {
            return false
          }
          const parsed = qs.parse(query.slice(1))
          return parsed.vue != null && parsed.type === 'style'
        },
      }

      const templateCompilerRule: RuleSetRule = {
        loader: require.resolve('./templateLoader'),
        options: vueLoaderOptions,
        resourceQuery: (query?: string) => {
          if (!query) {
            return false
          }
          const parsed = qs.parse(query.slice(1))
          return (
            parsed.vue != null &&
            parsed.type === 'template' &&
            (!parsed.lang || '__vue_compiled' in parsed)
          )
        },
      }

      rules.unshift(pitcherRule, stylePostRule)
      rules.push(templateCompilerRule)

      // 3.3 HMR support for imported types
      if (
        needHMR(vueLoaderOptions, compiler.options) &&
        vueCompiler.invalidateTypeCache
      ) {
        compiler.hooks.afterCompile.tap(id, (compilation) => {
          if (compilation.compiler === compiler) {
            for (const file of typeDepToSFCMap.keys()) {
              compilation.fileDependencies.add(file)
            }
          }
        })
        compiler.hooks.watchRun.tap(id, () => {
          if (!compiler.modifiedFiles) return
          for (const file of compiler.modifiedFiles) {
            vueCompiler.invalidateTypeCache(file)
            const affectedSFCs = typeDepToSFCMap.get(file)
            if (affectedSFCs) {
              for (const sfc of affectedSFCs) {
                // bust script resolve cache
                const desc = descriptorCache.get(sfc)
                if (desc) invalidateScript(desc)
                // force update importing SFC
                // @ts-ignore
                compiler.fileTimestamps.set(sfc, {
                  safeTime: Date.now(),
                  timestamp: Date.now(),
                })
              }
            }
          }
          for (const file of compiler.removedFiles!) {
            vueCompiler.invalidateTypeCache(file)
          }
        })
      }
    })
  }
}

export default VueLoaderPlugin
