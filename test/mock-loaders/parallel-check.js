const { isMainThread } = require('worker_threads')

module.exports = function (source) {
  if (!this.parallel || isMainThread) {
    throw new Error(
      `Expected loader to run in a parallel worker thread (parallel=${this.parallel}, isMainThread=${isMainThread})`
    )
  }
  return source
}
