/* 仅用于设计状态的容器类组件 */

export default {
  methods: {
    initRefList() {
      if (!this.widget || !this.widget.options) return
      if ((this.refList !== null) && this.widget.options && !!this.widget.options.name) {
        this.refList[this.widget.options.name] = this
      }
    },

    getWidgetRef(widgetName, showError) {
      let foundRef = this.refList[widgetName]
      if (!foundRef && !!showError) {
        this.$message.error(this.i18nt('render.hint.refNotFound') + widgetName)
      }
      return foundRef
    },

    registerToRefList(oldRefName) {
      if ((this.refList !== null) && this.widget.options && !!this.widget.options.name) {
        if (!!oldRefName) {
          delete this.refList[oldRefName]
        }
        this.refList[this.widget.options.name] = this
      }
    },

  }
}
