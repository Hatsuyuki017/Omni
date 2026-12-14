import SwiftUI

private extension Color {
    init(hex: String, fallback: UInt32) {
        let code = hex.hasPrefix("#") && hex.count == 7 ? UInt32(hex.dropFirst(), radix: 16) : nil
        let n = code ?? fallback
        self.init(red: Double(n >> 16) / 255, green: Double((n >> 8) & 255) / 255, blue: Double(n & 255) / 255)
    }
}

struct AgendaCard: View {
    static let size = CGSize(width: 332, height: 396)
    let plan: Agenda
    let floating, loading: Bool
    let pin: () -> Void
    let open: (CalendarLink) -> Void

    private var text: (String, String) -> String { plan.language.text }
    private var paper: Color { Color(hex: plan.palette.bg, fallback: 0xf5f0eb) }
    private var ink: Color { Color(hex: plan.palette.ink, fallback: 0x2c2c2c) }
    private var accent: Color { Color(hex: plan.palette.cats.first ?? "", fallback: 0x8b1a1a) }
    private var muted: Color { ink.opacity(0.7) }

    var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .center, spacing: 8) {
                HStack(alignment: .firstTextBaseline, spacing: 9) {
                    Text(verbatim: plan.date).font(plan.fonts.text(24, bold: true))
                    Text(verbatim: plan.weekday).font(plan.fonts.text(14)).foregroundStyle(muted)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .overlay(DragHandle())
                .help(text("拖动调整位置", "Drag to move"))
                Button(action: pin) {
                    Image(systemName: floating ? "pin.fill" : "pin")
                        .frame(width: 26, height: 30)
                        .foregroundStyle(floating ? accent : muted)
                }
                .help(floating ? text("固定到桌面", "Pin to desktop") : text("置于最前", "Float on top"))
                Button { open(.new) } label: {
                    Text(text("＋ 新建", "＋ New"))
                        .font(plan.fonts.text(13, bold: true)).foregroundStyle(paper)
                        .frame(width: 62, height: 27).background(accent, in: RoundedRectangle(cornerRadius: 3))
                }
                .help(text("新建计划", "New entry")).disabled(loading)
            }
            .padding(.horizontal, 19).padding(.top, 18)
            heading("i", text("今日计划", "Today"), plan.summary)
                .padding(.top, 9)
            strip.padding(.horizontal, 20).padding(.vertical, 5)
            heading("ii", text("时间安排", "Schedule"), Agenda.time(plan.minute))
                .padding(.top, 5).padding(.bottom, 8)
            rule
            if plan.rows.isEmpty {
                placeholder
            } else {
                schedule
                    .frame(height: plan.experiments.count >= 2 ? 100 : nil)
            }
            if !plan.experiments.isEmpty {
                rule
                experimentSummary
                    .frame(maxHeight: plan.experiments.count >= 2 ? .infinity : nil)
            }
            rule
            HStack(spacing: 7) {
                Text("Omni")
                    .font(plan.fonts.text(17, bold: true))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .overlay(DragHandle())
                Button { open(.calendar) } label: {
                    HStack(spacing: 5) {
                        Text(loading ? text("连接中…", "Connecting…") : text("打开日历", "Open calendar"))
                        Image(systemName: "arrow.up.right").font(.system(size: 10, weight: .semibold))
                    }
                    .font(plan.fonts.text(13))
                    .foregroundStyle(muted)
                }
                .disabled(loading)
            }
            .padding(.horizontal, 20).frame(height: 41)
        }
        .frame(width: Self.size.width, height: Self.size.height)
        .foregroundStyle(ink)
        .buttonStyle(.plain)
        .background(paper, in: RoundedRectangle(cornerRadius: 13, style: .continuous))
        .preferredColorScheme(.light)
    }

    private var rule: some View {
        Rectangle().fill(ink.opacity(0.16)).frame(height: 1)
    }

    private var experimentSummary: some View {
        Button { open(.experiments) } label: {
            VStack(spacing: 6) {
                HStack(alignment: .firstTextBaseline, spacing: 5) {
                    Text("iii").font(plan.fonts.mono(11)).foregroundStyle(accent)
                        .lineLimit(1).minimumScaleFactor(0.75).frame(width: 17, alignment: .leading)
                    Text(text("实验监控", "Experiments")).font(plan.fonts.text(14, bold: true))
                    Spacer()
                    Text(verbatim: String(plan.experiments.count)).font(plan.fonts.mono(12))
                    Image(systemName: "arrow.up.right").font(.system(size: 10, weight: .semibold))
                }
                ForEach(plan.experiments.prefix(2).indices, id: \.self) { index in
                    let run = plan.experiments[index]
                    VStack(spacing: 3) {
                        HStack(spacing: 8) {
                            Text(verbatim: run.name).font(plan.fonts.text(13))
                                .frame(maxWidth: .infinity, alignment: .leading)
                            if let fraction = run.fraction {
                                Text(verbatim: "\(Int((fraction * 100).rounded()))%").font(plan.fonts.mono(12))
                                    .foregroundStyle(run.stale ? muted : accent).fixedSize()
                            }
                            Text(verbatim: run.remaining).font(plan.fonts.text(12)).foregroundStyle(muted).fixedSize()
                        }
                        .lineLimit(1)
                        if let fraction = run.fraction {
                            GeometryReader { bounds in
                                Capsule().fill(ink.opacity(0.09))
                                    .overlay(alignment: .leading) {
                                        Capsule().fill(run.stale ? muted : accent).frame(width: bounds.size.width * fraction)
                                    }
                            }
                            .frame(height: 3)
                        }
                    }
                    .help(run.detail)
                }
            }
            .padding(.horizontal, 20).padding(.vertical, 8)
            .contentShape(Rectangle())
        }
        .fixedSize(horizontal: false, vertical: true)
        .disabled(loading)
    }

    private func heading(_ number: String, _ title: String, _ note: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            Text(verbatim: number).font(plan.fonts.mono(11))
                .foregroundStyle(accent).frame(width: 17, alignment: .leading)
            Text(verbatim: title).font(plan.fonts.text(14, bold: true))
            Spacer()
            Text(verbatim: note).font(plan.fonts.mono(12)).foregroundStyle(muted)
        }
        .padding(.horizontal, 20)
        .overlay(DragHandle())
    }

    private var strip: some View {
        VStack(spacing: 2) {
            Canvas { context, size in
                func x(_ minute: Int) -> CGFloat { size.width * CGFloat(minute) / 1440 }
                context.fill(Path(CGRect(x: 0, y: 5, width: size.width, height: 6)), with: .color(ink.opacity(0.09)))
                for row in plan.rows {
                    let block = CGRect(x: x(row.start), y: 5, width: x(row.end - row.start), height: 6)
                    let color = row.end <= plan.minute ? ink.opacity(0.28) :
                        (row.start <= plan.minute ? accent : accent.opacity(0.5))
                    context.fill(Path(block), with: .color(color))
                }
                let cursor = CGRect(x: x(plan.minute) - 1, y: 1, width: 2, height: 14)
                context.fill(Path(cursor), with: .color(ink))
            }
            .frame(height: 16)
            .help(text("现在", "Now") + " " + Agenda.time(plan.minute))
            HStack(spacing: 0) {
                ForEach([0, 6, 12, 18, 24], id: \.self) { hour in
                    if hour > 0 { Spacer(minLength: 0) }
                    Text(verbatim: String(format: "%02d", hour))
                }
            }
            .font(plan.fonts.mono(10)).foregroundStyle(muted)
        }
    }

    @ViewBuilder private var placeholder: some View {
        VStack(spacing: 10) {
            Image(systemName: plan.unreadable ? "exclamationmark.triangle" : "book")
                .font(.system(size: 28, weight: .light)).foregroundStyle(accent)
            Text(plan.unreadable ? text("暂时无法读取日历", "Calendar unavailable") : text("今天还没有安排", "No plans today"))
                .font(plan.fonts.text(16, bold: true))
            Text(plan.unreadable ? text("请检查 Study Ledger 数据文件", "Check the Study Ledger data file.") : text("点击右上角的「新建」添加计划", "Choose “New” to add an entry."))
                .font(plan.fonts.text(13)).foregroundStyle(muted)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .overlay(DragHandle())
    }

    private var schedule: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: 0) {
                    ForEach(plan.rows.indices, id: \.self) { i in
                        row(plan.rows[i], phase: plan.phase(i)).id(i)
                    }
                }

            }
            .onAppear { if let i = plan.focus { proxy.scrollTo(i, anchor: .top) } }
            .onChange(of: plan.focus) { index in
                if let index { proxy.scrollTo(index, anchor: .top) }
            }
        }
    }

    private func row(_ entry: Agenda.Row, phase: Agenda.Phase) -> some View {
        let active = phase == .current
        return HStack(spacing: 11) {
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: Agenda.time(entry.start)).fontWeight(.semibold)
                Text(verbatim: Agenda.time(entry.end)).foregroundStyle(muted)
            }
            .font(plan.fonts.mono(12))
            Rectangle().fill(ink.opacity(0.22)).frame(width: 1, height: 29)
            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: entry.title).font(plan.fonts.text(15, bold: true))
                if !entry.detail.isEmpty {
                    Text(verbatim: entry.detail).font(plan.fonts.text(13)).foregroundStyle(muted)
                }
            }
            .lineLimit(1)
            .frame(maxWidth: .infinity, alignment: .leading)
            if active || phase == .next {
                Text(active ? text("进行中", "Now") : text("下一项", "Next"))
                    .font(plan.fonts.text(12, bold: true))
                    .foregroundStyle(active ? accent : muted)
                    .fixedSize()
            }
        }
        .padding(.horizontal, 20).frame(height: 50)
        .background { Rectangle().fill(ink.opacity(active ? 0.06 : 0)) }
        .overlay(alignment: .leading) { if active { Rectangle().fill(accent).frame(width: 3) } }
        .overlay(alignment: .bottom) { rule }
        .opacity(phase == .past ? 0.72 : 1)
        .help([entry.title, entry.detail].filter { !$0.isEmpty }.joined(separator: "\n"))
    }
}

// Capture drags over non-interactive content without stealing scrolls or button clicks.
private struct DragHandle: NSViewRepresentable {
    class Handle: NSView {
        override func mouseDown(with event: NSEvent) { window?.performDrag(with: event) }
    }
    func makeNSView(context: Context) -> Handle { Handle() }
    func updateNSView(_ view: Handle, context: Context) {}
}
