const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// ---------- 游戏逻辑 ----------
function newNumbers() {
  // 生成4个 1~13 的随机数
  return Array.from({ length: 4 }, () => Math.floor(Math.random() * 13) + 1);
}

// 每个房间的游戏状态
const rooms = {};

function getOrCreateRoom(roomId) {
  if (!rooms[roomId]) {
    rooms[roomId] = {
      numbers: newNumbers(),
      players: {}, // socketId -> { nickname, hand: [] }
      winner: null,
      openNew: false, // 是否等待下一局
    };
  }
  return rooms[roomId];
}

// 计算表达式 (op, a, b) 返回结果或 null
function calc(op, a, b) {
  if (op === '+') return a + b;
  if (op === '-') return a - b;
  if (op === '*') return a * b;
  if (op === '/') {
    if (b === 0) return null;
    const res = a / b;
    // 只接受整除结果（避免分数，简化游戏）
    if (res !== Math.floor(res)) return null;
    return res;
  }
  return null;
}

// ---------- 静态页面 ----------
app.get('/', (req, res) => {
  res.send(`
<!DOCTYPE html>

<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>24点联机对战</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Segoe UI', sans-serif; background: #1a1a2e; color: #eee; min-height: 100vh; display: flex; justify-content: center; align-items: center; }
    .container { background: #16213e; border-radius: 20px; padding: 30px; max-width: 550px; width: 90%; box-shadow: 0 10px 30px rgba(0,0,0,0.5); }
    h1 { text-align: center; color: #e94560; margin-bottom: 15px; font-size: 1.8em; }
    #login { text-align: center; margin-bottom: 20px; }
    #login input { padding: 10px 15px; border-radius: 10px; border: none; margin: 5px; font-size: 1em; }
    #login button { padding: 10px 25px; border: none; border-radius: 10px; background: #e94560; color: white; font-size: 1em; cursor: pointer; }
    #game-area { display: none; }
    .cards { display: flex; justify-content: center; gap: 15px; flex-wrap: wrap; margin: 20px 0; }
    .card { width: 80px; height: 100px; background: #0f3460; border-radius: 12px; display: flex; justify-content: center; align-items: center; font-size: 2.5em; font-weight: bold; color: #eee; cursor: pointer; transition: 0.2s; user-select: none; }
    .card.selected { border: 4px solid #e94560; transform: scale(1.1); }
    .ops { display: flex; justify-content: center; gap: 10px; margin: 15px 0; flex-wrap: wrap; }
    .op-btn { width: 60px; height: 60px; background: #1a1a2e; border: 2px solid #e94560; border-radius: 12px; font-size: 1.8em; color: #e94560; cursor: pointer; font-weight: bold; transition: 0.2s; }
    .op-btn:active { background: #e94560; color: #fff; }
    .op-btn.disabled { opacity: 0.3; pointer-events: none; }
    .info { text-align: center; margin: 15px 0; font-size: 1em; }
    .info span { background: #0f3460; padding: 5px 12px; border-radius: 8px; margin: 0 5px; }
    #expression { background: #0f3460; padding: 10px; border-radius: 10px; min-height: 40px; text-align: center; margin: 10px 0; font-size: 1.2em; word-break: break-all; }
    #result-msg { text-align: center; font-size: 1.2em; color: #e94560; margin-top: 10px; min-height: 30px; }
    #players-list { text-align: center; margin: 10px 0; font-size: 0.9em; color: #aaa; }
    .reset-btn { display: block; margin: 15px auto; padding: 10px 30px; border: none; border-radius: 10px; background: #533483; color: white; font-size: 1em; cursor: pointer; }
    .room-input { width: 120px; }
    @media (max-width: 480px) {
      .card { width: 60px; height: 80px; font-size: 1.8em; }
      .op-btn { width: 50px; height: 50px; font-size: 1.5em; }
    }
  </style>
</head>
<body>
<div class="container">
  <h1>🎯 24点联机</h1>
  <div id="login">
    <input type="text" id="nickname" placeholder="昵称" maxlength="8" value="玩家" />
    <input type="text" id="room" class="room-input" placeholder="房间号(空=新房间)" />
    <button onclick="joinGame()">加入游戏</button>
    <div style="margin-top:8px; color:#aaa; font-size:0.9em;">手机/电脑同开，一起算24点！</div>
  </div>
  <div id="game-area">
    <div id="players-list"></div>
    <div class="cards" id="cards"></div>
    <div id="expression">点击卡片和运算符</div>
    <div class="ops" id="ops">
      <button class="op-btn" data-op="+">+</button>
      <button class="op-btn" data-op="-">−</button>
      <button class="op-btn" data-op="*">×</button>
      <button class="op-btn" data-op="/">÷</button>
    </div>
    <button class="reset-btn" onclick="resetSelection()">重置选择</button>
    <div id="result-msg"></div>
  </div>
</div>
<script src="/socket.io/socket.io.js"></script>
<script>
  let socket;
  let selectedCards = []; // 存储选中的卡片索引
  let selectedOp = null;  // 当前选中的运算符
  let currentNumbers = [];
  let myNickname = '';
  let myRoom = '';

  function joinGame() {
    myNickname = document.getElementById('nickname').value.trim() || '玩家';
    let room = document.getElementById('room').value.trim();
    if (!room) room = Math.random().toString(36).substring(2,6).toUpperCase();
    myRoom = room;
    document.getElementById('login').style.display = 'none';
    document.getElementById('game-area').style.display = 'block';
    document.querySelector('h1').textContent = '🎯 24点联机 · 房间 ' + room;

    socket = io();

    socket.emit('join', { room, nickname: myNickname });

    socket.on('state', (data) => {
      currentNumbers = data.numbers;
      renderCards(currentNumbers);
      document.getElementById('result-msg').textContent = '';
      selectedCards = [];
      selectedOp = null;
      updateExpression();
      updatePlayers(data.players);
    });

    socket.on('update', (data) => {
      currentNumbers = data.numbers;
      renderCards(currentNumbers);
      updatePlayers(data.players);
    });

    socket.on('win', (data) => {
      document.getElementById('result-msg').textContent = '🏆 ' + data.winner + ' 赢了！新牌已发';
    });

    socket.on('error', (msg) => {
      document.getElementById('result-msg').textContent = '❌ ' + msg;
    });
  }

  function renderCards(nums) {
    const container = document.getElementById('cards');
    container.innerHTML = '';
    nums.forEach((n, idx) => {
      const div = document.createElement('div');
      div.className = 'card';
      if (selectedCards.includes(idx)) div.classList.add('selected');
      // 显示数字 face
      div.textContent = n;
      div.dataset.index = idx;
      div.addEventListener('click', () => cardClick(idx));
      container.appendChild(div);
    });
  }

  function cardClick(idx) {
    if (!currentNumbers || idx >= currentNumbers.length) return;
    // 如果已经选中这张卡，再次点击取消选中
    if (selectedCards.includes(idx)) {
      selectedCards = selectedCards.filter(i => i !== idx);
      selectedOp = null;
      updateExpression();
      renderCards(currentNumbers);
      return;
    }
    // 还没有选择运算符 -> 选择第一张卡
    if (selectedCards.length === 0) {
      selectedCards = [idx];
      updateExpression();
      renderCards(currentNumbers);
      return;
    }
    // 已选一张卡且未选运算符 -> 不允许选第二张，必须选运算符
    if (selectedCards.length === 1 && selectedOp === null) {
      // 忽略点击另一张卡？提示用户选运算符
      document.getElementById('result-msg').textContent = '请先选运算符';
      return;
    }
    // 已选一张卡+运算符 -> 点击第二张卡触发计算
    if (selectedCards.length === 1 && selectedOp !== null) {
      const idx1 = selectedCards[0];
      if (idx === idx1) {
        // 点击同一张卡，取消选择
        selectedCards = [];
        selectedOp = null;
        updateExpression();
        renderCards(currentNumbers);
        return;
      }
      const val1 = currentNumbers[idx1];
      const val2 = currentNumbers[idx];
      const result = calc(selectedOp, val1, val2);
      if (result === null) {
        document.getElementById('result-msg').textContent = '运算无效（除法不整除）';
        // 清除选择
        selectedCards = [];
        selectedOp = null;
        updateExpression();
        renderCards(currentNumbers);
        return;
      }
      // 发送运算到服务器
      socket.emit('calc', { idx1, idx2, op: selectedOp, result });
      selectedCards = [];
      selectedOp = null;
      updateExpression();
      // 等待服务器下发新状态
    }
  }

  // 全局运算符点击（通过事件委托）
  document.querySelector('.ops').addEventListener('click', (e) => {
    const btn = e.target.closest('.op-btn');
    if (!btn) return;
    if (!currentNumbers || selectedCards.length !== 1) {
      document.getElementById('result-msg').textContent = '请先选中一张卡片';
      return;
    }
    selectedOp = btn.dataset.op;
    updateExpression();
  });

  function updateExpression() {
    const expDiv = document.getElementById('expression');
    if (selectedCards.length === 0) {
      expDiv.textContent = '点击卡片开始';
    } else if (selectedCards.length === 1 && selectedOp === null) {
      expDiv.textContent = '选中：' + currentNumbers[selectedCards[0]] + ' 请选运算符';
    } else if (selectedCards.length === 1 && selectedOp !== null) {
      expDiv.textContent = currentNumbers[selectedCards[0]] + ' ' + selectedOp + ' ?';
    }
  }

  function updatePlayers(players) {
    const el = document.getElementById('players-list');
    const names = Object.values(players || {}).join(' · ');
    el.textContent = '在线玩家：' + (names || '无');
  }

  function resetSelection() {
    selectedCards = [];
    selectedOp = null;
    updateExpression();
    renderCards(currentNumbers);
    document.getElementById('result-msg').textContent = '';
  }

  // 服务端运算函数（与后端一致）
  function calc(op, a, b) {
    if (op === '+') return a + b;
    if (op === '-') return a - b;
    if (op === '*') return a * b;
    if (op === '/') {
      if (b === 0) return null;
      const res = a / b;
      if (res !== Math.floor(res)) return null;
      return res;
    }
    return null;
  }
</script>
</body>
</html>

  `);
});

// ---------- Socket.IO 游戏逻辑 ----------
io.on('connection', (socket) => {
  let roomId = null;
  let nickname = '玩家';

  socket.on('join', (data) => {
    roomId = data.room;
    nickname = data.nickname || '玩家';
    const room = getOrCreateRoom(roomId);
    socket.join(roomId);

    // 保存玩家
    room.players[socket.id] = { nickname, hand: [] };
    // 通知全员状态
    io.to(roomId).emit('state', {
      numbers: room.numbers,
      players: Object.fromEntries(Object.entries(room.players).map(([id, p]) => [id, p.nickname]))
    });
  });

  socket.on('calc', (data) => {
    if (!roomId) return;
    const room = rooms[roomId];
    if (!room) return;
    const { idx1, idx2, op, result } = data;
    const nums = room.numbers;

    // 验证索引有效、结果有效
    if (idx1 === idx2 || idx1 < 0 || idx2 < 0 || idx1 >= nums.length || idx2 >= nums.length) {
      socket.emit('error', '不合法的操作');
      return;
    }
    // 运算结果已经是整数且在 1~100 内（防止溢出）
    if (result === null || result < 0 || result > 1000) {
      socket.emit('error', '运算结果无效');
      return;
    }

    // 检查这两张卡是否还存在（可能别人同时操作？暂时不做严格锁，简单处理）
    // 更新数字：移除 idx1, idx2（注意索引大小顺序）
    const newNums = nums.filter((_, i) => i !== idx1 && i !== idx2);
    // 如果 idx2 > idx1，实际前面的删除后 idx2 会变化？上面的 filter 没问题
    newNums.push(result);
    room.numbers = newNums;

    // 广播新状态
    io.to(roomId).emit('update', {
      numbers: room.numbers,
      players: Object.fromEntries(Object.entries(room.players).map(([id, p]) => [id, p.nickname]))
    });

    // 检查是否只剩一个数字且等于24
    if (newNums.length === 1 && newNums[0] === 24) {
      // 宣布胜利
      io.to(roomId).emit('win', { winner: nickname });
      // 重置为随机新局
      room.numbers = newNumbers();
      setTimeout(() => {
        io.to(roomId).emit('state', {
          numbers: room.numbers,
          players: Object.fromEntries(Object.entries(room.players).map(([id, p]) => [id, p.nickname]))
        });
      }, 1000);
    }
  });

  socket.on('disconnect', () => {
    if (roomId && rooms[roomId]) {
      delete rooms[roomId].players[socket.id];
      if (Object.keys(rooms[roomId].players).length === 0) {
        delete rooms[roomId]; // 房间无人自动回收
      } else {
        io.to(roomId).emit('update', {
          numbers: rooms[roomId].numbers,
          players: Object.fromEntries(Object.entries(rooms[roomId].players).map(([id, p]) => [id, p.nickname]))
        });
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('Server running on port ' + PORT);
});