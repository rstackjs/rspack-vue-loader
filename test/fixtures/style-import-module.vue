<template>
  <div :class="[$style.red, named.red]"></div>
</template>

<style src="./style-import-module.css" module></style>
<style src="./style-import-module.css" module="named" scoped></style>
