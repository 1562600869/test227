class VoiceNotesApp {
    constructor() {
        this.db = null;
        this.recognition = null;
        this.isListening = false;
        this.currentLanguage = 'zh-CN';
        this.selectedNoteId = null;
        this.notes = [];
        
        this.init();
    }

    async init() {
        await this.initDB();
        this.initSpeechRecognition();
        this.bindEvents();
        await this.loadNotes();
        this.registerServiceWorker();
    }

    initDB() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open('VoiceNotesDB', 2);
            
            request.onerror = () => reject(request.error);
            
            request.onsuccess = () => {
                this.db = request.result;
                resolve();
            };
            
            request.onupgradeneeded = (event) => {
                const db = event.target.result;
                let store;
                if (!db.objectStoreNames.contains('notes')) {
                    store = db.createObjectStore('notes', { keyPath: 'id', autoIncrement: true });
                } else {
                    store = event.target.transaction.objectStore('notes');
                }
                if (!store.indexNames.contains('timestamp')) {
                    store.createIndex('timestamp', 'timestamp', { unique: false });
                }
            };
        });
    }

    initSpeechRecognition() {
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        
        if (!SpeechRecognition) {
            alert('您的浏览器不支持语音识别功能，请使用Chrome或Edge浏览器');
            return;
        }

        this.recognition = new SpeechRecognition();
        this.recognition.continuous = true;
        this.recognition.interimResults = true;
        this.recognition.lang = this.currentLanguage;

        this.recognition.onstart = () => {
            this.isListening = true;
            this.updateRecordingUI();
        };

        this.recognition.onend = () => {
            if (this.isListening) {
                this.recognition.start();
            }
        };

        this.recognition.onresult = (event) => {
            let interimTranscript = '';
            let finalTranscript = '';

            for (let i = event.resultIndex; i < event.results.length; i++) {
                const transcript = event.results[i][0].transcript;
                if (event.results[i].isFinal) {
                    finalTranscript += transcript;
                } else {
                    interimTranscript += transcript;
                }
            }

            this.displayResults(interimTranscript, finalTranscript);

            if (finalTranscript) {
                this.handleFinalResult(finalTranscript.trim());
            }
        };

        this.recognition.onerror = (event) => {
            console.error('语音识别错误:', event.error);
            if (event.error === 'not-allowed') {
                alert('请允许麦克风权限');
            }
        };
    }

    bindEvents() {
        document.getElementById('recordBtn').addEventListener('click', () => {
            this.toggleRecording();
        });

        document.querySelectorAll('input[name="language"]').forEach(radio => {
            radio.addEventListener('change', (e) => {
                this.setLanguage(e.target.value);
            });
        });

        document.getElementById('searchInput').addEventListener('input', (e) => {
            this.highlightKeywords(e.target.value);
        });

        document.getElementById('clearSearchBtn').addEventListener('click', () => {
            document.getElementById('searchInput').value = '';
            this.highlightKeywords('');
        });

        document.getElementById('exportBtn').addEventListener('click', () => {
            this.exportNotes();
        });

        document.getElementById('newNoteBtn').addEventListener('click', () => {
            this.createNewNote();
        });
    }

    setLanguage(lang) {
        this.currentLanguage = lang;
        if (this.recognition) {
            this.recognition.lang = lang;
        }
    }

    toggleRecording() {
        if (!this.recognition) return;

        if (this.isListening) {
            this.stopRecording();
        } else {
            this.startRecording();
        }
    }

    startRecording() {
        this.recognition.start();
        this.isListening = true;
        this.updateRecordingUI();
    }

    stopRecording() {
        this.isListening = false;
        this.recognition.stop();
        this.updateRecordingUI();
        
        document.getElementById('interimResult').textContent = '';
        document.getElementById('finalResult').textContent = '';
    }

    updateRecordingUI() {
        const recordBtn = document.getElementById('recordBtn');
        const statusIndicator = document.getElementById('statusIndicator');

        if (this.isListening) {
            recordBtn.textContent = '停止录音';
            recordBtn.classList.add('recording');
            statusIndicator.textContent = '● 录音中...';
            statusIndicator.classList.add('recording');
        } else {
            recordBtn.textContent = '开始录音';
            recordBtn.classList.remove('recording');
            statusIndicator.textContent = '● 就绪';
            statusIndicator.classList.remove('recording');
        }
    }

    displayResults(interim, final) {
        document.getElementById('interimResult').textContent = interim;
        if (final) {
            document.getElementById('finalResult').textContent = final;
        }
    }

    handleFinalResult(text) {
        if (this.handleVoiceCommand(text)) {
            return;
        }
        this.saveNote(text);
    }

    handleVoiceCommand(text) {
        const commands = {
            '删除这条': () => this.deleteSelectedNote(),
            '新建笔记': () => this.createNewNote(),
            '切换英文': () => this.switchLanguage('en-US'),
            '切换中文': () => this.switchLanguage('zh-CN'),
            'delete this': () => this.deleteSelectedNote(),
            'new note': () => this.createNewNote(),
            'switch to english': () => this.switchLanguage('en-US'),
            'switch to chinese': () => this.switchLanguage('zh-CN')
        };

        for (const [command, action] of Object.entries(commands)) {
            if (text.toLowerCase().includes(command.toLowerCase())) {
                action();
                return true;
            }
        }
        return false;
    }

    switchLanguage(lang) {
        const radio = document.querySelector(`input[name="language"][value="${lang}"]`);
        if (radio) {
            radio.checked = true;
            this.setLanguage(lang);
        }
    }

    async saveNote(content) {
        const title = content.substring(0, 20) + (content.length > 20 ? '...' : '');
        const note = {
            title,
            content,
            timestamp: Date.now()
        };

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['notes'], 'readwrite');
            const store = transaction.objectStore('notes');
            const request = store.add(note);

            request.onsuccess = async () => {
                note.id = request.result;
                this.notes.push(note);
                this.renderNote(note);
                this.updateEmptyState();
                resolve(note);
            };

            request.onerror = () => reject(request.error);
        });
    }

    async loadNotes() {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['notes'], 'readonly');
            const store = transaction.objectStore('notes');
            const index = store.index('timestamp');
            const request = index.openCursor(null, 'prev');

            this.notes = [];

            request.onsuccess = (event) => {
                const cursor = event.target.result;
                if (cursor) {
                    this.notes.push(cursor.value);
                    cursor.continue();
                } else {
                    this.renderAllNotes();
                    this.updateEmptyState();
                    resolve();
                }
            };

            request.onerror = () => reject(request.error);
        });
    }

    renderAllNotes() {
        const container = document.getElementById('notesContainer');
        container.innerHTML = '';
        this.notes.forEach(note => this.renderNote(note));
    }

    renderNote(note) {
        const container = document.getElementById('notesContainer');
        const card = document.createElement('div');
        card.className = 'note-card';
        card.dataset.id = note.id;
        
        const date = new Date(note.timestamp);
        const timeStr = date.toLocaleString('zh-CN');

        card.innerHTML = `
            <div class="note-header">
                <div class="note-title">${this.escapeHtml(note.title)}</div>
                <div class="note-time">${timeStr}</div>
            </div>
            <textarea class="note-content" data-id="${note.id}">${this.escapeHtml(note.content)}</textarea>
            <div class="note-actions">
                <button class="btn btn-small btn-danger" onclick="app.deleteNote(${note.id})">删除</button>
            </div>
        `;

        card.addEventListener('click', (e) => {
            if (!e.target.classList.contains('note-content') && !e.target.classList.contains('btn')) {
                this.selectNote(note.id);
            }
        });

        const textarea = card.querySelector('.note-content');
        textarea.addEventListener('blur', (e) => {
            this.updateNoteContent(note.id, e.target.value);
        });

        container.insertBefore(card, container.firstChild);
        return card;
    }

    selectNote(id) {
        document.querySelectorAll('.note-card').forEach(card => {
            card.classList.remove('selected');
        });
        const card = document.querySelector(`.note-card[data-id="${id}"]`);
        if (card) {
            card.classList.add('selected');
            this.selectedNoteId = id;
        }
    }

    deleteSelectedNote() {
        if (this.selectedNoteId) {
            this.deleteNote(this.selectedNoteId);
        }
    }

    async deleteNote(id) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['notes'], 'readwrite');
            const store = transaction.objectStore('notes');
            const request = store.delete(id);

            request.onsuccess = () => {
                this.notes = this.notes.filter(note => note.id !== id);
                const card = document.querySelector(`.note-card[data-id="${id}"]`);
                if (card) card.remove();
                if (this.selectedNoteId === id) {
                    this.selectedNoteId = null;
                }
                this.updateEmptyState();
                resolve();
            };

            request.onerror = () => reject(request.error);
        });
    }

    async updateNoteContent(id, content) {
        const note = this.notes.find(n => n.id === id);
        if (!note) return;

        note.content = content;
        note.title = content.substring(0, 20) + (content.length > 20 ? '...' : '');

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['notes'], 'readwrite');
            const store = transaction.objectStore('notes');
            const request = store.put(note);

            request.onsuccess = () => {
                const card = document.querySelector(`.note-card[data-id="${id}"]`);
                if (card) {
                    card.querySelector('.note-title').textContent = note.title;
                }
                resolve();
            };

            request.onerror = () => reject(request.error);
        });
    }

    createNewNote() {
        this.saveNote('');
    }

    highlightKeywords(keyword) {
        const cards = document.querySelectorAll('.note-card');
        
        cards.forEach(card => {
            const content = card.querySelector('.note-content');
            const originalText = content.value;
            
            if (keyword && originalText.toLowerCase().includes(keyword.toLowerCase())) {
                card.style.display = 'block';
            } else if (keyword) {
                card.style.display = 'none';
            } else {
                card.style.display = 'block';
            }
        });

        const titles = document.querySelectorAll('.note-title');
        titles.forEach(title => {
            const originalText = title.textContent;
            title.innerHTML = this.escapeHtml(originalText);
            
            if (keyword) {
                const regex = new RegExp(`(${keyword})`, 'gi');
                title.innerHTML = originalText.replace(regex, '<span class="highlight">$1</span>');
            }
        });
    }

    exportNotes() {
        if (this.notes.length === 0) {
            alert('没有笔记可以导出');
            return;
        }

        let content = '语音笔记导出\n';
        content += '='.repeat(50) + '\n\n';

        this.notes.forEach(note => {
            const date = new Date(note.timestamp).toLocaleString('zh-CN');
            content += `【时间】${date}\n`;
            content += `【标题】${note.title}\n`;
            content += `【内容】\n${note.content}\n`;
            content += '-'.repeat(50) + '\n\n';
        });

        const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `语音笔记_${new Date().toLocaleDateString('zh-CN').replace(/\//g, '-')}.txt`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    updateEmptyState() {
        const container = document.getElementById('notesContainer');
        if (this.notes.length === 0) {
            container.innerHTML = `
                <div class="empty-state">
                    <p>📝 还没有笔记，点击"开始录音"创建第一条笔记吧！</p>
                </div>
            `;
        } else {
            const emptyState = container.querySelector('.empty-state');
            if (emptyState) emptyState.remove();
        }
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    registerServiceWorker() {
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('/service-worker.js')
                .then(registration => {
                    console.log('ServiceWorker 注册成功:', registration.scope);
                })
                .catch(error => {
                    console.log('ServiceWorker 注册失败:', error);
                });
        }
    }
}

const app = new VoiceNotesApp();