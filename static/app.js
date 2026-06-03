(function () {
    const state = {
        questions: [],
        selectedTags: new Set(),
        expandedQuestionIds: new Set(),
        editingQuestionId: null,
        tagSuggestions: {
            company: [],
            tech: [],
        },
        isDrawerOpen: false,
        isFiltersOpen: false,
    };

    const dom = {
        questionCount: document.getElementById("questionCount"),
        visibleCount: document.getElementById("visibleCount"),
        selectedCount: document.getElementById("selectedCount"),
        filterSummary: document.getElementById("filterSummary"),
        statusMessage: document.getElementById("statusMessage"),
        companyFilterHint: document.getElementById("companyFilterHint"),
        techFilterHint: document.getElementById("techFilterHint"),
        companyFilterList: document.getElementById("companyFilterList"),
        techFilterList: document.getElementById("techFilterList"),
        filtersPanel: document.getElementById("filtersPanel"),
        toggleFiltersButton: document.getElementById("toggleFiltersButton"),
        clearFiltersButton: document.getElementById("clearFiltersButton"),
        questionList: document.getElementById("questionList"),
        printButton: document.getElementById("printButton"),
        newQuestionButton: document.getElementById("newQuestionButton"),
        drawerBackdrop: document.getElementById("drawerBackdrop"),
        editorDrawer: document.getElementById("editorDrawer"),
        closeDrawerButton: document.getElementById("closeDrawerButton"),
        editorHeading: document.getElementById("editorHeading"),
        questionForm: document.getElementById("questionForm"),
        titleInput: document.getElementById("titleInput"),
        companyTagsInput: document.getElementById("companyTagsInput"),
        techTagsInput: document.getElementById("techTagsInput"),
        companySuggestions: document.getElementById("companySuggestions"),
        techSuggestions: document.getElementById("techSuggestions"),
        answerInput: document.getElementById("answerInput"),
        preview: document.getElementById("preview"),
        resetFormButton: document.getElementById("resetFormButton"),
        deleteQuestionButton: document.getElementById("deleteQuestionButton"),
        saveQuestionButton: document.getElementById("saveQuestionButton"),
        printContainer: document.getElementById("printContainer"),
    };

    const markdownOptions = {
        gfm: true,
        breaks: true,
        headerIds: false,
        mangle: false,
    };

    if (window.marked) {
        window.marked.setOptions(markdownOptions);
    }

    function compareQuestions(left, right) {
        return right.updated_at.localeCompare(left.updated_at) || right.id - left.id;
    }

    function normalizeTagKey(type, name) {
        return `${type}:${name}`;
    }

    function escapeHtml(value) {
        return String(value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function renderMarkdown(markdown) {
        if (!markdown || !window.marked) {
            return '<p class="text-sm text-slate-500">暂无答案内容。</p>';
        }
        return window.marked.parse(markdown);
    }

    function parseTagInput(value) {
        const seen = new Set();
        return value
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean)
            .filter((item) => {
                const marker = item.toLocaleLowerCase();
                if (seen.has(marker)) {
                    return false;
                }
                seen.add(marker);
                return true;
            });
    }

    function updateStatus(message, tone) {
        if (!message) {
            dom.statusMessage.className = "mt-4 hidden rounded-2xl border px-4 py-3 text-sm";
            dom.statusMessage.textContent = "";
            return;
        }

        const palette =
            tone === "error"
                ? "mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
                : "mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700";

        dom.statusMessage.className = palette;
        dom.statusMessage.textContent = message;
    }

    async function apiFetch(url, options) {
        const requestOptions = options || {};
        const headers = new Headers(requestOptions.headers || {});
        if (requestOptions.body && !headers.has("Content-Type")) {
            headers.set("Content-Type", "application/json");
        }

        const response = await fetch(url, {
            ...requestOptions,
            headers,
        });

        if (response.status === 204) {
            return null;
        }

        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            throw new Error(data.detail || "请求失败，请稍后重试。");
        }
        return data;
    }

    async function loadAllData() {
        const [questionsPayload, tagsPayload] = await Promise.all([
            apiFetch("/api/questions"),
            apiFetch("/api/tags"),
        ]);

        state.questions = (questionsPayload.questions || []).sort(compareQuestions);
        const tags = tagsPayload.tags || [];
        state.tagSuggestions.company = tags
            .filter((tag) => tag.type === "company")
            .map((tag) => tag.name);
        state.tagSuggestions.tech = tags
            .filter((tag) => tag.type === "tech")
            .map((tag) => tag.name);

        const validQuestionIds = new Set(state.questions.map((question) => question.id));
        state.expandedQuestionIds.forEach((questionId) => {
            if (!validQuestionIds.has(questionId)) {
                state.expandedQuestionIds.delete(questionId);
            }
        });

        Array.from(state.selectedTags).forEach((tagKey) => {
            const [type, name] = tagKey.split(":");
            if (!state.tagSuggestions[type] || !state.tagSuggestions[type].includes(name)) {
                state.selectedTags.delete(tagKey);
            }
        });
    }

    function getFilteredQuestions() {
        if (state.selectedTags.size === 0) {
            return state.questions;
        }

        return state.questions.filter((question) => {
            const matches = [
                ...question.company_tags.map((tag) => normalizeTagKey("company", tag)),
                ...question.tech_tags.map((tag) => normalizeTagKey("tech", tag)),
            ];
            return matches.some((tagKey) => state.selectedTags.has(tagKey));
        });
    }

    function renderTagPills(tags, type) {
        if (!tags.length) {
            return '<p class="text-sm text-slate-400">暂无标签</p>';
        }

        return tags
            .map((tag) => {
                const tagKey = normalizeTagKey(type, tag);
                const selected = state.selectedTags.has(tagKey);
                const classes = selected
                    ? "border-ember bg-ember text-white shadow-sm"
                    : "border-line bg-white text-slate-700 hover:border-ember/40 hover:text-ember";

                return `
                    <button
                        type="button"
                        data-filter-key="${escapeHtml(tagKey)}"
                        class="rounded-full border px-3 py-1.5 text-sm font-medium transition ${classes}"
                    >
                        ${escapeHtml(tag)}
                    </button>
                `;
            })
            .join("");
    }

    function renderFilters() {
        dom.companyFilterHint.textContent = `${state.tagSuggestions.company.length} 个`;
        dom.techFilterHint.textContent = `${state.tagSuggestions.tech.length} 个`;
        dom.companyFilterList.innerHTML = renderTagPills(state.tagSuggestions.company, "company");
        dom.techFilterList.innerHTML = renderTagPills(state.tagSuggestions.tech, "tech");

        dom.selectedCount.textContent = String(state.selectedTags.size);
        dom.filterSummary.textContent =
            state.selectedTags.size === 0
                ? "当前未选择标签，显示完整题库。"
                : `已选择 ${state.selectedTags.size} 个标签，筛选规则为命中任一标签即显示。`;
    }

    function renderQuestions() {
        const filteredQuestions = getFilteredQuestions();
        dom.questionCount.textContent = String(state.questions.length);
        dom.visibleCount.textContent = String(filteredQuestions.length);

        if (!filteredQuestions.length) {
            dom.questionList.innerHTML = `
                <section class="grain-panel rounded-[2rem] border border-white/70 px-6 py-12 text-center shadow-floating">
                    <h3 class="font-display text-2xl font-semibold text-ink">还没有匹配的题目</h3>
                    <p class="mt-3 text-sm leading-7 text-slate-600">
                        可以清空筛选，或者直接从右侧面板录入新的题目与标签。
                    </p>
                </section>
            `;
            return;
        }

        dom.questionList.innerHTML = filteredQuestions
            .map((question) => {
                const isExpanded = state.expandedQuestionIds.has(question.id);
                const companyTags = question.company_tags
                    .map(
                        (tag) => `
                            <span class="rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-800">
                                ${escapeHtml(tag)}
                            </span>
                        `
                    )
                    .join("");
                const techTags = question.tech_tags
                    .map(
                        (tag) => `
                            <span class="rounded-full bg-teal-100 px-3 py-1 text-xs font-medium text-teal-800">
                                ${escapeHtml(tag)}
                            </span>
                        `
                    )
                    .join("");

                return `
                    <article class="grain-panel overflow-hidden rounded-[2rem] border border-white/70 p-5 shadow-floating sm:p-6">
                        <div class="flex flex-col gap-4">
                            <div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                                <div>
                                    <p class="text-xs uppercase tracking-[0.22em] text-slate-400">Question #${question.id}</p>
                                    <h3 class="mt-2 font-display text-2xl font-semibold leading-tight text-ink">
                                        ${escapeHtml(question.title)}
                                    </h3>
                                    <div class="mt-4 flex flex-wrap gap-2">
                                        ${companyTags || ""}
                                        ${techTags || ""}
                                    </div>
                                </div>
                                <div class="flex shrink-0 flex-wrap gap-3">
                                    <button
                                        type="button"
                                        data-action="toggle-answer"
                                        data-question-id="${question.id}"
                                        class="rounded-full border border-line bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:border-fern/40 hover:text-fern"
                                    >
                                        ${isExpanded ? "隐藏答案" : "显示答案"}
                                    </button>
                                    <button
                                        type="button"
                                        data-action="edit-question"
                                        data-question-id="${question.id}"
                                        class="rounded-full bg-ink px-4 py-2.5 text-sm font-medium text-white transition hover:bg-slate-800"
                                    >
                                        编辑
                                    </button>
                                </div>
                            </div>
                            <div class="rounded-[1.5rem] border border-line/90 bg-white/85 p-4">
                                ${
                                    isExpanded
                                        ? `<div class="markdown-body prose prose-stone max-w-none prose-headings:font-display prose-pre:bg-slate-900 prose-pre:text-slate-50 prose-code:before:content-none prose-code:after:content-none">${renderMarkdown(question.answer_markdown)}</div>`
                                        : '<p class="text-sm leading-7 text-slate-500">答案已折叠，点击“显示答案”进行背诵自测。</p>'
                                }
                            </div>
                        </div>
                    </article>
                `;
            })
            .join("");
    }

    function renderAll() {
        renderFilters();
        renderQuestions();
        renderEditorState();
    }

    function setDrawerOpen(isOpen) {
        state.isDrawerOpen = isOpen;
        dom.editorDrawer.dataset.open = isOpen ? "true" : "false";
        dom.drawerBackdrop.classList.toggle("hidden", !isOpen);
    }

    function resetForm() {
        state.editingQuestionId = null;
        dom.questionForm.reset();
        dom.preview.innerHTML = '<p class="text-sm text-slate-400">在这里可以实时预览 Markdown 渲染效果。</p>';
        updateSuggestionPanel("company");
        updateSuggestionPanel("tech");
        renderEditorState();
    }

    function fillForm(question) {
        state.editingQuestionId = question ? question.id : null;
        dom.titleInput.value = question ? question.title : "";
        dom.companyTagsInput.value = question ? question.company_tags.join(", ") : "";
        dom.techTagsInput.value = question ? question.tech_tags.join(", ") : "";
        dom.answerInput.value = question ? question.answer_markdown : "";
        refreshPreview();
        renderEditorState();
    }

    function renderEditorState() {
        const isEditing = state.editingQuestionId !== null;
        dom.editorHeading.textContent = isEditing ? `编辑题目 #${state.editingQuestionId}` : "新增题目";
        dom.deleteQuestionButton.classList.toggle("hidden", !isEditing);
        dom.saveQuestionButton.textContent = isEditing ? "保存修改" : "保存题目";
    }

    function refreshPreview() {
        const value = dom.answerInput.value.trim();
        if (!value) {
            dom.preview.innerHTML = '<p class="text-sm text-slate-400">在这里可以实时预览 Markdown 渲染效果。</p>';
            return;
        }
        dom.preview.innerHTML = renderMarkdown(value);
    }

    function getInputAndSuggestions(type) {
        if (type === "company") {
            return {
                input: dom.companyTagsInput,
                panel: dom.companySuggestions,
                options: state.tagSuggestions.company,
            };
        }
        return {
            input: dom.techTagsInput,
            panel: dom.techSuggestions,
            options: state.tagSuggestions.tech,
        };
    }

    function normalizeInputValue(input) {
        input.value = parseTagInput(input.value).join(", ");
    }

    function updateSuggestionPanel(type) {
        const { input, panel, options } = getInputAndSuggestions(type);
        const currentTags = parseTagInput(input.value);
        const term = input.value.split(",").pop().trim().toLocaleLowerCase();
        const existing = new Set(currentTags.map((tag) => tag.toLocaleLowerCase()));

        const matches = options
            .filter((option) => !existing.has(option.toLocaleLowerCase()))
            .filter((option) => (term ? option.toLocaleLowerCase().includes(term) : true))
            .slice(0, 6);

        if (!matches.length || document.activeElement !== input) {
            panel.classList.add("hidden");
            panel.innerHTML = "";
            return;
        }

        panel.classList.remove("hidden");
        panel.innerHTML = matches
            .map(
                (option) => `
                    <button
                        type="button"
                        data-suggestion-type="${type}"
                        data-suggestion-value="${escapeHtml(option)}"
                        class="mb-2 w-full rounded-xl border border-transparent px-3 py-2 text-left text-sm text-slate-700 transition last:mb-0 hover:border-ember/30 hover:bg-amber-50"
                    >
                        ${escapeHtml(option)}
                    </button>
                `
            )
            .join("");
    }

    function applySuggestion(type, suggestion) {
        const { input, panel } = getInputAndSuggestions(type);
        const committed = input.value
            .split(",")
            .slice(0, -1)
            .map((item) => item.trim())
            .filter(Boolean);

        if (!committed.some((item) => item.toLocaleLowerCase() === suggestion.toLocaleLowerCase())) {
            committed.push(suggestion);
        }

        input.value = committed.length ? `${committed.join(", ")}, ` : `${suggestion}, `;
        panel.classList.add("hidden");
        panel.innerHTML = "";
        input.focus();
    }

    function collectFormPayload() {
        return {
            title: dom.titleInput.value.trim(),
            answer_markdown: dom.answerInput.value,
            company_tags: parseTagInput(dom.companyTagsInput.value),
            tech_tags: parseTagInput(dom.techTagsInput.value),
        };
    }

    async function handleSave(event) {
        event.preventDefault();
        updateStatus("");
        normalizeInputValue(dom.companyTagsInput);
        normalizeInputValue(dom.techTagsInput);

        const payload = collectFormPayload();
        if (!payload.title) {
            updateStatus("题目不能为空。", "error");
            dom.titleInput.focus();
            return;
        }

        const editingId = state.editingQuestionId;
        const url = editingId === null ? "/api/questions" : `/api/questions/${editingId}`;
        const method = editingId === null ? "POST" : "PUT";

        dom.saveQuestionButton.disabled = true;
        dom.saveQuestionButton.classList.add("opacity-70", "cursor-not-allowed");

        try {
            const response = await apiFetch(url, {
                method,
                body: JSON.stringify(payload),
            });

            await loadAllData();
            fillForm(response.question);
            setDrawerOpen(true);
            updateStatus(editingId === null ? "题目已创建。" : "题目已更新。", "success");
            renderAll();
        } catch (error) {
            updateStatus(error.message || "保存失败，请稍后重试。", "error");
        } finally {
            dom.saveQuestionButton.disabled = false;
            dom.saveQuestionButton.classList.remove("opacity-70", "cursor-not-allowed");
        }
    }

    async function handleDelete() {
        if (state.editingQuestionId === null) {
            return;
        }

        const confirmed = window.confirm("确认删除这道题目吗？删除后无法恢复。");
        if (!confirmed) {
            return;
        }

        try {
            await apiFetch(`/api/questions/${state.editingQuestionId}`, {
                method: "DELETE",
            });
            await loadAllData();
            resetForm();
            setDrawerOpen(false);
            updateStatus("题目已删除。", "success");
            renderAll();
        } catch (error) {
            updateStatus(error.message || "删除失败，请稍后重试。", "error");
        }
    }

    function startCreatingQuestion() {
        resetForm();
        setDrawerOpen(true);
        dom.titleInput.focus();
    }

    function startEditingQuestion(questionId) {
        const question = state.questions.find((item) => item.id === questionId);
        if (!question) {
            updateStatus("没有找到要编辑的题目。", "error");
            return;
        }
        fillForm(question);
        setDrawerOpen(true);
    }

    function handleQuestionListClick(event) {
        const target = event.target.closest("[data-action]");
        if (!target) {
            return;
        }

        const questionId = Number(target.dataset.questionId);
        if (!Number.isFinite(questionId)) {
            return;
        }

        if (target.dataset.action === "toggle-answer") {
            if (state.expandedQuestionIds.has(questionId)) {
                state.expandedQuestionIds.delete(questionId);
            } else {
                state.expandedQuestionIds.add(questionId);
            }
            renderQuestions();
            return;
        }

        if (target.dataset.action === "edit-question") {
            startEditingQuestion(questionId);
        }
    }

    function handleFilterClick(event) {
        const button = event.target.closest("[data-filter-key]");
        if (!button) {
            return;
        }

        const tagKey = button.dataset.filterKey;
        if (state.selectedTags.has(tagKey)) {
            state.selectedTags.delete(tagKey);
        } else {
            state.selectedTags.add(tagKey);
        }

        renderFilters();
        renderQuestions();
    }

    function buildPrintView() {
        document.body.classList.add("printing-mode");
        const printableQuestions = [...state.questions].sort(compareQuestions);
        dom.printContainer.innerHTML = `
            <section class="space-y-6">
                <header class="mb-8 border-b border-stone-300 pb-5">
                    <p class="text-xs uppercase tracking-[0.24em] text-stone-500">A4 Print</p>
                    <h1 class="mt-2 font-display text-3xl font-semibold text-stone-900">${escapeHtml(window.APP_CONFIG.appName || "面试题库管理与背诵")}</h1>
                    <p class="mt-2 text-sm leading-6 text-stone-600">
                        打印范围为全部题目；答案显示状态遵循打印前页面中每道题当前的展开/收起状态。
                    </p>
                </header>
                ${printableQuestions
                    .map((question) => {
                        const showAnswer = state.expandedQuestionIds.has(question.id);
                        return `
                            <article class="print-card">
                                <div class="mb-3 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                                    <span>题目 #${question.id}</span>
                                    ${question.company_tags
                                        .map(
                                            (tag) =>
                                                `<span class="rounded-full border border-stone-300 px-2 py-0.5">${escapeHtml(tag)}</span>`
                                        )
                                        .join("")}
                                    ${question.tech_tags
                                        .map(
                                            (tag) =>
                                                `<span class="rounded-full border border-stone-300 px-2 py-0.5">${escapeHtml(tag)}</span>`
                                        )
                                        .join("")}
                                </div>
                                <h2 class="font-display text-2xl font-semibold leading-tight text-stone-900">${escapeHtml(question.title)}</h2>
                                ${
                                    showAnswer
                                        ? `<div class="print-markdown prose prose-stone mt-4 max-w-none prose-headings:font-display prose-code:before:content-none prose-code:after:content-none">${renderMarkdown(question.answer_markdown)}</div>`
                                        : '<p class="mt-4 text-sm italic text-stone-500">答案在页面中处于折叠状态，本次打印未展开。</p>'
                                }
                            </article>
                        `;
                    })
                    .join("")}
            </section>
        `;
    }

    function cleanupPrintView() {
        document.body.classList.remove("printing-mode");
        dom.printContainer.innerHTML = "";
    }

    async function initialize() {
        updateStatus("");
        try {
            await loadAllData();
            renderAll();
            resetForm();
            updateStatus("题库已就绪，可以开始录题或背诵。", "success");
        } catch (error) {
            updateStatus(error.message || "初始化失败，请检查后端是否正常运行。", "error");
            dom.filterSummary.textContent = "加载失败，请刷新重试。";
        }
    }

    dom.toggleFiltersButton.addEventListener("click", function () {
        state.isFiltersOpen = !state.isFiltersOpen;
        dom.filtersPanel.classList.toggle("hidden", !state.isFiltersOpen);
        dom.toggleFiltersButton.textContent = state.isFiltersOpen ? "收起" : "展开";
    });

    dom.clearFiltersButton.addEventListener("click", function () {
        state.selectedTags.clear();
        renderFilters();
        renderQuestions();
    });

    dom.companyFilterList.addEventListener("click", handleFilterClick);
    dom.techFilterList.addEventListener("click", handleFilterClick);
    dom.questionList.addEventListener("click", handleQuestionListClick);
    dom.newQuestionButton.addEventListener("click", startCreatingQuestion);
    dom.closeDrawerButton.addEventListener("click", function () {
        setDrawerOpen(false);
    });
    dom.drawerBackdrop.addEventListener("click", function () {
        setDrawerOpen(false);
    });
    dom.questionForm.addEventListener("submit", handleSave);
    dom.answerInput.addEventListener("input", refreshPreview);
    dom.resetFormButton.addEventListener("click", startCreatingQuestion);
    dom.deleteQuestionButton.addEventListener("click", handleDelete);
    dom.printButton.addEventListener("click", function () {
        buildPrintView();
        window.print();
    });

    ["company", "tech"].forEach(function (type) {
        const { input, panel } = getInputAndSuggestions(type);
        input.addEventListener("input", function () {
            updateSuggestionPanel(type);
        });
        input.addEventListener("focus", function () {
            updateSuggestionPanel(type);
        });
        input.addEventListener("blur", function () {
            window.setTimeout(function () {
                normalizeInputValue(input);
                panel.classList.add("hidden");
                panel.innerHTML = "";
            }, 120);
        });
        panel.addEventListener("click", function (event) {
            const button = event.target.closest("[data-suggestion-value]");
            if (!button) {
                return;
            }
            applySuggestion(type, button.dataset.suggestionValue || "");
        });
    });

    document.addEventListener("keydown", function (event) {
        if (event.key === "Escape") {
            dom.companySuggestions.classList.add("hidden");
            dom.techSuggestions.classList.add("hidden");
            if (window.innerWidth < 1024) {
                setDrawerOpen(false);
            }
        }
    });

    window.addEventListener("beforeprint", buildPrintView);
    window.addEventListener("afterprint", cleanupPrintView);

    initialize();
})();
