<!--
  启动伪装登录页
  ---------------------------------------------------------------
  外观按常见的后台/客户端登录页设计，刻意不使用游戏主题的字体与配色，
  避免一眼看出是游戏。规则：
    · 账号、密码各最多 18 个字符，只接受可打印 ASCII（汉字直接打不进去）
    · 两者都满 18 位、且勾选了协议方框，才能进入，不校验账号密码内容
    · 协议链接是摆设：点击无任何反应
    · 纯白极简：白底、细边框、无阴影装饰，与正式界面同一套"干净"；主按钮黑底白字，
      提示文字深灰 —— 不用任何品牌蓝，整页只有黑白灰三级
  ---------------------------------------------------------------
-->
<template>
  <div class="disguise-login">
    <div class="login-card">
      <h1 class="login-title">用户登录</h1>

      <div class="field">
        <label class="field-label" for="dl-account">账号</label>
        <input
          id="dl-account"
          ref="accountEl"
          :value="account"
          class="field-input"
          type="text"
          maxlength="18"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          @input="onInput('account', $event)"
          @keyup.enter="submit"
        />
      </div>

      <div class="field">
        <label class="field-label" for="dl-password">密码</label>
        <input
          id="dl-password"
          :value="password"
          class="field-input"
          type="password"
          maxlength="18"
          autocomplete="off"
          spellcheck="false"
          @input="onInput('password', $event)"
          @keyup.enter="submit"
        />
      </div>

      <div class="field agree-row">
        <label class="agree-check">
          <input v-model="agreed" type="checkbox" @change="onAgreeChange" />
        </label>
        <a class="agree-link" href="#" @click.prevent>我已详细阅读并同意《用户协议与隐私政策》</a>
      </div>

      <p class="error" :class="{ show: !!error }">{{ error }}</p>

      <button type="button" class="submit-btn" @click="submit">登 录</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue';

defineOptions({ name: 'DisguiseLogin' });

const emit = defineEmits<{ (e: 'unlock'): void }>();

const MAX_LEN = 18;

const account = ref('');
const password = ref('');
const agreed = ref(false);
const error = ref('');
const accountEl = ref<HTMLInputElement>();

/** 只保留可打印 ASCII：汉字、全角符号一律剔除 */
const sanitize = (v: string) => v.replace(/[^\x20-\x7E]/g, '').slice(0, MAX_LEN);

const onInput = (which: 'account' | 'password', e: Event) => {
  const el = e.target as HTMLInputElement;
  const clean = sanitize(el.value);
  if (el.value !== clean) el.value = clean;
  if (which === 'account') account.value = clean;
  else password.value = clean;
  if (error.value) error.value = '';
};

const submit = () => {
  if (account.value.length < MAX_LEN || password.value.length < MAX_LEN) {
    error.value = '账号或密码格式不正确';
    return;
  }
  if (!agreed.value) {
    error.value = '请先阅读并同意《用户协议与隐私政策》';
    return;
  }
  error.value = '';
  emit('unlock');
};

/** 补勾协议后立刻收掉红字，不用等再点一次登录 */
const onAgreeChange = () => {
  if (agreed.value && error.value) error.value = '';
};

onMounted(() => {
  void nextTick(() => accountEl.value?.focus());
});
</script>

<style scoped>
.disguise-login {
  position: fixed;
  inset: 0;
  z-index: 99999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  box-sizing: border-box;
  background: #ffffff;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Microsoft YaHei', 'PingFang SC',
    'Hiragino Sans GB', Arial, sans-serif;
  -webkit-font-smoothing: antialiased;
}

.login-card {
  width: 100%;
  max-width: 400px;
  padding: 36px 32px 32px;
  border: 1px solid #e6e6e6;
  border-radius: 10px;
  background: #ffffff;
  box-shadow: none;
  box-sizing: border-box;
}

.login-title {
  margin: 0 0 28px;
  font-size: 19px;
  font-weight: 600;
  letter-spacing: 2px;
  color: #171717;
  text-align: center;
}

.field {
  display: flex;
  align-items: center;
  margin-bottom: 18px;
}

.field-label {
  flex: 0 0 auto;
  width: 52px;
  font-size: 14px;
  color: #4b4b4b;
  cursor: default;
}

.field-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 38px;
  padding: 0 12px;
  border: 1px solid #dcdcdc;
  border-radius: 4px;
  background: #ffffff;
  font-family: inherit;
  font-size: 14px;
  color: #171717;
  outline: none;
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

.field-input:hover {
  border-color: #bdbdbd;
}

.field-input:focus {
  border-color: #171717;
  box-shadow: 0 0 0 2px rgba(23, 23, 23, 0.08);
}

/* 第三行：勾选框 + 协议链接 */
.agree-row {
  gap: 8px;
  margin-top: 2px;
  margin-bottom: 10px;
}

.agree-check {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  cursor: pointer;
}

.agree-check input {
  position: relative;
  width: 14px;
  height: 14px;
  margin: 0;
  border: 1px solid #c4c4c4;
  border-radius: 2px;
  background: #ffffff;
  cursor: pointer;
  appearance: none;
  -webkit-appearance: none;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.agree-check input:checked {
  border-color: #171717;
  background: #171717;
}

.agree-check input:checked::after {
  content: '';
  position: absolute;
  top: 1px;
  left: 4px;
  width: 4px;
  height: 8px;
  border: solid #ffffff;
  border-width: 0 1.5px 1.5px 0;
  transform: rotate(45deg);
}

.agree-link {
  font-size: 13px;
  color: #5a5a5a;
  text-decoration: underline;
  text-underline-offset: 3px;
  text-decoration-color: #cfcfcf;
  cursor: pointer;
  user-select: none;
  transition: color 0.16s ease, text-decoration-color 0.16s ease;
}

.agree-link:hover {
  color: #171717;
  text-decoration-color: #9a9a9a;
}

.error {
  min-height: 18px;
  margin: 0 0 10px;
  padding-left: 52px;
  font-size: 12px;
  line-height: 18px;
  color: #f53f3f;
  visibility: hidden;
}

.error.show {
  visibility: visible;
}

.submit-btn {
  display: block;
  width: 100%;
  height: 40px;
  border: 1px solid #171717;
  border-radius: 4px;
  background: #171717;
  font-family: inherit;
  font-size: 15px;
  letter-spacing: 4px;
  color: #ffffff;
  cursor: pointer;
  transition: background-color 0.2s ease, border-color 0.2s ease;
}

.submit-btn:hover {
  background: #333333;
  border-color: #333333;
}

.submit-btn:active {
  background: #000000;
  border-color: #000000;
}
</style>
